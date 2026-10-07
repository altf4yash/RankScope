import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Link2, Loader2, Sparkles, Target, Trash2, UserRoundPlus, UsersRound } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { ToolResult } from '@/components/marketing/ToolResults';
import { ToolRunContext } from '@/components/marketing/ToolkitResults';
import { NoSites, SiteSelect, useMarketingSite } from '@/components/marketing/useMarketingSite';
import { PageTitle, Panel, PanelHeader } from '@/components/shell';
import { api } from '@/lib/api';
import { timeAgo } from '@/lib/format';
import { cn } from '@/lib/utils';
import { confirmAction } from '@/components/confirm';

/**
 * Marketing agent: the toolkit (Postroom's modules). Every tool is rendered from the spec the server
 * sends — its fields become the form — so a tool added on the server appears here with no new screen.
 */

const PLATFORM_LABELS = { facebook: 'Facebook', instagram: 'Instagram', linkedin: 'LinkedIn', x: 'X', youtube: 'YouTube', google_business: 'Google Business' };
const ACTION_ICONS = { setFollowerTarget: Target, saveLead: UserRoundPlus, addLinks: Link2, addOutlets: Link2, savePersonas: UsersRound };
/** Where an action's result can be seen, offered in its toast. */
const ACTION_DESTINATION = { saveLead: ['leads', 'Open leads'], addLinks: ['links', 'Open links'], addOutlets: ['links', 'Open links'], savePersonas: ['brand', 'Open brand'] };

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

function Field({ field, value, onChange, personas = [] }) {
  const id = `tool-${field.key}`;
  let control;
  if (field.kind === 'platform') {
    const options = field.options ?? Object.keys(PLATFORM_LABELS);
    control = (
      <select id={id} value={value ?? ''} onChange={(event) => onChange(event.target.value)} className="h-8 w-full rounded-md border border-input bg-background px-2 text-[13px]">
        {options.map((platform) => (
          <option key={platform} value={platform}>
            {PLATFORM_LABELS[platform] ?? platform}
          </option>
        ))}
      </select>
    );
  } else if (field.kind === 'persona') {
    // The brand's personas are offered; any other audience can be typed
    control = (
      <>
        <input id={id} list={`${id}-list`} value={value ?? ''} placeholder={personas.length ? 'Pick a persona or type one' : field.placeholder ?? ''} onChange={(event) => onChange(event.target.value)} className="h-8 w-full rounded-md border border-input bg-background px-2.5 text-[13px]" />
        <datalist id={`${id}-list`}>
          {personas.map((name) => (
            <option key={name} value={name} />
          ))}
        </datalist>
      </>
    );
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
      <select id={id} value={value ?? ''} onChange={(event) => onChange(event.target.value)} className="h-8 w-full rounded-md border border-input bg-background px-2 text-[13px]">
        {field.options.map((option) => (
          <option key={option} value={option}>
            {option}
          </option>
        ))}
      </select>
    );
  } else if (field.kind === 'textarea') {
    control = <textarea id={id} rows={3} value={value ?? ''} placeholder={field.placeholder ?? ''} onChange={(event) => onChange(event.target.value)} className="w-full rounded-md border border-input bg-background px-2.5 py-1.5 text-[13px]" />;
  } else {
    control = <input id={id} type={field.kind === 'number' ? 'number' : 'text'} value={value ?? ''} placeholder={field.placeholder ?? ''} onChange={(event) => onChange(event.target.value)} className="h-8 w-full rounded-md border border-input bg-background px-2.5 text-[13px]" />;
  }
  return (
    <div className="space-y-1.5">
      {field.kind === 'platforms' ? <div className="text-sm font-medium">{field.label}</div> : <label htmlFor={id} className="text-sm font-medium">{field.label}</label>}
      {control}
      {field.hint && <p className="text-xs text-muted-foreground">{field.hint}</p>}
    </div>
  );
}

function SiteTools({ siteId, sites }) {
  const site = sites.find((entry) => entry.id === siteId);
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const [tools, setTools] = useState(null);
  const [personas, setPersonas] = useState([]);
  const [runs, setRuns] = useState([]);
  const [run, setRun] = useState(null);
  const [form, setForm] = useState({});
  const [busy, setBusy] = useState(null);

  const toolId = params.get('tool');
  const runId = params.get('run');
  const tool = tools?.find((entry) => entry.id === toolId) ?? tools?.[0] ?? null;
  const setParam = (changes) => {
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries(changes)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    setParams(next, { replace: true });
  };

  useEffect(() => {
    api
      .marketingTools(siteId)
      .then((data) => {
        setTools(data.tools);
        setPersonas(data.personas ?? []);
      })
      .catch((err) => toast.error(err.message));
  }, [siteId]);

  // A fresh form, with the spec's defaults, whenever the tool changes
  useEffect(() => {
    if (tool) setForm(Object.fromEntries(tool.fields.map((field) => [field.key, field.default ?? (field.kind === 'platforms' ? [] : '')])));
  }, [tool]);

  const loadRuns = useCallback(async () => {
    if (!tool) return;
    try {
      setRuns(await api.toolRuns(siteId, tool.id));
    } catch (err) {
      toast.error(err.message);
    }
  }, [siteId, tool]);

  useEffect(() => {
    loadRuns();
  }, [loadRuns]);

  useEffect(() => {
    if (!runId) return setRun(null);
    api.toolRun(siteId, runId).then(setRun).catch((err) => toast.error(err.message));
    return undefined;
  }, [siteId, runId]);

  const groups = useMemo(() => {
    const out = new Map();
    for (const entry of tools ?? []) out.set(entry.group, [...(out.get(entry.group) ?? []), entry]);
    return [...out.entries()];
  }, [tools]);

  const submit = async (event) => {
    event.preventDefault();
    setBusy('run');
    try {
      const created = await api.runTool(siteId, tool.id, form);
      toast.success(`${tool.name} is ready`);
      await loadRuns();
      setParam({ run: created.id });
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(null);
    }
  };

  const action = async (actionId) => {
    setBusy(actionId);
    try {
      const result = await api.toolAction(siteId, run.id, actionId);
      const [section, label] = ACTION_DESTINATION[actionId] ?? [];
      toast.success(result.message ?? 'Done', section ? { action: { label, onClick: () => navigate(`/marketing/${siteId}/${section}`) } } : undefined);
      if (actionId === 'savePersonas') api.marketingTools(siteId).then((data) => setPersonas(data.personas ?? [])).catch(() => {});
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
  return (
    <div className="space-y-4">
      <PageTitle title="Tools" description={`${site?.name ?? ''} · Postroom's toolkit, written for this brand`} actions={<SiteSelect siteId={siteId} sites={sites} section="tools" />} />

      <div className="grid gap-4 lg:grid-cols-[220px_minmax(0,1fr)]">
        <select
          aria-label="Tool"
          value={tool?.id ?? ''}
          onChange={(event) => setParam({ tool: event.target.value, run: null })}
          className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm lg:hidden"
        >
          {groups.map(([group, list]) => (
            <optgroup key={group} label={group}>
              {list.map((entry) => (
                <option key={entry.id} value={entry.id}>
                  {entry.name}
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
                  onClick={() => setParam({ tool: entry.id, run: null })}
                  className={cn('block w-full whitespace-nowrap rounded-md px-2 py-1.5 text-left text-[13px]', entry.id === tool?.id ? 'bg-primary/10 font-medium text-primary' : 'hover:bg-muted/60')}
                >
                  {entry.name}
                </button>
              ))}
            </div>
          ))}
        </nav>

        <div className="min-w-0 space-y-4">
          {tool && (
            <Panel>
              <PanelHeader title={tool.name} description={tool.job} />
              <form className="space-y-3 p-4" onSubmit={submit}>
                {tool.fields.map((field) => (
                  <Field key={field.key} field={field} personas={personas} value={form[field.key]} onChange={(value) => setForm((current) => ({ ...current, [field.key]: value }))} />
                ))}
                {tool.note && <p className="text-xs text-muted-foreground">{tool.note}</p>}
                <Button type="submit" size="sm" needs="write" disabled={Boolean(busy)}>
                  {busy === 'run' ? <Loader2 className="animate-spin" /> : <Sparkles />} {busy === 'run' ? 'Working… (10–30 seconds)' : `Run ${tool.name}`}
                </Button>
              </form>
            </Panel>
          )}

          {run && (
            <div className="space-y-3">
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
                  (tool?.actions ?? []).map((entry) => {
                    const Icon = ACTION_ICONS[entry.id] ?? Sparkles;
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
                    <button type="button" onClick={() => setParam({ run: entry.id })} className={cn('min-w-0 flex-1 text-left text-[13px]', entry.id === runId && 'font-medium text-primary')}>
                      <div className="truncate">{entry.title}</div>
                      <div className="text-xs text-muted-foreground">
                        {entry.status === 'failed' ? 'failed · ' : ''}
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
