import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { AlertTriangle, Ban, CheckCircle2, Loader2, Play, Settings2, Sparkles } from 'lucide-react';
import { toast } from 'sonner';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Metric, MetricRow, Panel, PanelHeader } from '@/components/shell';
import { SettingsHeader, SETTINGS_SECTIONS } from '@/components/settings/SettingsHeader';
import { AppSettingsSection } from '@/pages/AppSettingsPage';
import { UsersSection } from '@/pages/UsersPage';
import { confirmAction } from '@/components/confirm';
import { EmptyState } from '@/components/shared';
import { useSites } from '@/hooks/useSites';
import { api } from '@/lib/api';
import { useDataChanged } from '@/lib/assistant';
import { FEATURES, taskShown } from '@/lib/features';
import { useAuth, useBlockedReason } from '@/lib/auth';
import { timeAgo } from '@/lib/format';

/**
 * Settings, one screen in sections (`?section=`): Automation (per site, below), SEO, Marketing and AI
 * (the App settings keys, admins only) and Users (admins only).
 *
 * Automation: what the agent does on its own, and what it may spend doing it.
 *
 * Every schedule here used to be an environment variable applied to every site at once, which meant
 * nobody could see what was scheduled without reading a deploy config. Two of these tasks cost money
 * per run, so the spend cap sits on the same screen as the schedules rather than somewhere else.
 */

const FREQUENCIES = [
  { value: 'off', label: 'Off' },
  // Only offered to a task that declares it (publishing): see `frequencies` on the server's task list
  { value: 'continuous', label: 'Every 15 min' },
  { value: 'daily', label: 'Daily' },
  { value: 'weekly', label: 'Weekly' },
  { value: 'monthly', label: 'Monthly' },
];
const frequencyLabel = (value) => FREQUENCIES.find((entry) => entry.value === value)?.label ?? value;
// What we recommend for results; a paid task's default is off, which is not advice (server `advised`)
const advisedOf = (task) => task.advised ?? task.recommended;
// For the monthly cost of a change. Only tasks with a cost per run count, and none of those runs every 15 minutes
const RUNS_A_MONTH = { off: 0, daily: 30, weekly: 30 / 7, monthly: 1 };

const usd = (value) => (value == null ? '—' : `$${value > 0 && value < 1 ? value.toFixed(3) : value.toFixed(2)}`);

export function SettingsPage() {
  const [params] = useSearchParams();
  const { appMode, can } = useAuth();
  const section = SETTINGS_SECTIONS.find((entry) => entry.id === params.get('section'))?.id ?? 'automation';
  const admin = appMode && can('admin');
  if (section === 'users' && admin) return <UsersSection />;
  if (['seo', 'marketing', 'ai', ...(FEATURES.calling ? ['calling'] : []), 'n8n'].includes(section) && admin) return <AppSettingsSection section={section} />;
  return <AutomationSettings />;
}

function AutomationSettings() {
  const { siteId } = useParams();
  const navigate = useNavigate();
  const { sites } = useSites();

  useEffect(() => {
    if (siteId || !sites?.length) return;
    navigate(`/settings/${sites[0].id}`, { replace: true });
  }, [siteId, sites, navigate]);

  if (sites && !sites.length) {
    return (
      <>
        <SettingsHeader section="automation" />
        <EmptyState
          icon={Settings2}
          title="No sites yet"
          description="Automation is configured per site, so add one first."
          action={
            <Button asChild needs="admin" size="sm">
              <Link to="/sites">Add a site</Link>
            </Button>
          }
        />
      </>
    );
  }
  if (!siteId) return <Skeleton className="h-96 rounded-lg" />;
  return <SiteSettings key={siteId} siteId={siteId} sites={sites ?? []} />;
}

function SiteSettings({ siteId, sites }) {
  const navigate = useNavigate();
  const site = sites.find((entry) => entry.id === siteId);
  const [plan, setPlan] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(null);
  const [budgetDraft, setBudgetDraft] = useState('');

  const load = useCallback(async () => {
    try {
      const report = await api.automation(siteId);
      setPlan(report);
      setBudgetDraft(report.budgetUsd == null ? '' : String(report.budgetUsd));
      setError(null);
    } catch (err) {
      setError(err.message);
    }
  }, [siteId]);
  // A task the assistant turned on or off, or a pause, shows at once
  useDataChanged('automation', load);

  useEffect(() => {
    load();
  }, [load]);

  const save = async (patch, message) => {
    setBusy('save');
    try {
      const next = await api.updateAutomation(siteId, patch);
      setPlan(next);
      if (message) toast.success(message);
    } catch (err) {
      toast.error(err.message);
      await load();
    } finally {
      setBusy(null);
    }
  };

  const runNow = async () => {
    setBusy('run');
    try {
      const { ran, ...next } = await api.runAutomation(siteId);
      setPlan(next);
      const done = ran.filter((entry) => entry.detail);
      const failed = ran.filter((entry) => entry.error);
      const skipped = ran.filter((entry) => entry.skipped);
      if (failed.length) toast.error(`${failed[0].task}: ${failed[0].error}`);
      else if (done.length) toast.success(`Ran ${done.map((entry) => entry.task).join(', ')}`);
      else if (skipped.length) toast.info(`Nothing to do yet: ${skipped.map((entry) => `${entry.task} (${entry.skipped})`).join('; ')}`);
      else toast.info('Nothing was due');
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(null);
    }
  };

  const title = (
    <SettingsHeader
      section="automation"
      description={site ? `${site.name} · what the agent does on its own, and what it may spend` : null}
      actions={
        sites.length > 1 && (
          <Select value={siteId} onValueChange={(id) => navigate(`/settings/${id}`)}>
            <SelectTrigger size="sm" className="h-8 w-40 text-[13px]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {sites.map((entry) => (
                <SelectItem key={entry.id} value={entry.id}>
                  {entry.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )
      }
    />
  );

  if (error) {
    return (
      <>
        {title}
        <Alert variant="destructive">
          <AlertTriangle className="size-4" />
          <AlertTitle>Could not load settings</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      </>
    );
  }
  if (!plan) {
    return (
      <>
        {title}
        <Skeleton className="h-96 rounded-lg" />
      </>
    );
  }

  const tasks = plan.tasks.filter(taskShown);
  const dueCount = tasks.filter((task) => task.due).length;
  // Tasks whose schedule differs from the one we recommend for results (a paid task starts off, but is advised on)
  const offRecommended = tasks.filter((task) => advisedOf(task) && task.frequency !== advisedOf(task));

  const applyRecommended = async () => {
    const lines = offRecommended.map((task) => `${task.label}: ${frequencyLabel(task.frequency)} → ${frequencyLabel(advisedOf(task))}`);
    const extra = offRecommended.reduce(
      (total, task) => total + (task.costPerRun ?? 0) * ((RUNS_A_MONTH[advisedOf(task)] ?? 0) - (RUNS_A_MONTH[task.frequency] ?? 0)),
      0,
    );
    const costs = [
      extra > 0 ? `About ${usd(extra)} a month more in AI calls, within the spend cap below.` : null,
      offRecommended.some((task) => task.id === 'calling') ? 'AI calling rings each new enquiry and is paid per minute (Smartflo and the voice AI).' : null,
    ].filter(Boolean);
    const ok = await confirmAction({
      title: `Use the recommended schedule for ${offRecommended.length} ${offRecommended.length === 1 ? 'task' : 'tasks'}?`,
      description: `${lines.join('. ')}. ${costs.join(' ')} You can change any of them again afterwards.`,
      confirmLabel: 'Use recommended',
      destructive: false,
    });
    if (!ok) return;
    await save(
      { schedules: Object.fromEntries(offRecommended.map((task) => [task.id, advisedOf(task)])) },
      'Recommended schedule set',
    );
  };

  return (
    <>
      {title}

      {plan.paused && (
        <Alert>
          <Ban className="size-4" />
          <AlertTitle>Automation is paused</AlertTitle>
          <AlertDescription>
            Nothing runs on its own for this site. The schedules below are kept and take effect again when you
            resume.
          </AlertDescription>
        </Alert>
      )}

      {/* The one-click way to the schedule we recommend for results; each task can still be changed below */}
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-lg border bg-card px-4 py-2.5">
        {offRecommended.length > 0 ? (
          <>
            <p className="min-w-0 text-[13px]">
              <Sparkles className="mr-1.5 inline size-3.5 text-primary" />
              {offRecommended.length} {offRecommended.length === 1 ? 'task differs' : 'tasks differ'} from the recommended schedule
              <span className="text-muted-foreground"> · what we suggest for results, paid tasks included</span>
            </p>
            <Button size="sm" className="h-7 shrink-0 text-xs" needs="admin" disabled={busy != null} onClick={applyRecommended}>
              Turn on recommended
            </Button>
          </>
        ) : (
          <p className="flex items-center gap-1.5 text-[13px] text-muted-foreground">
            <CheckCircle2 className="size-3.5 text-emerald-600" />
            Every task is on the recommended schedule.
          </p>
        )}
      </div>

      <MetricRow>
        <Metric label="Spent this month" value={usd(plan.spentUsd)} hint="drafts and visibility sweeps" />
        <Metric
          label="Monthly cap"
          value={plan.budgetUsd == null ? 'None' : usd(plan.budgetUsd)}
          hint={plan.remainingUsd == null ? 'no ceiling set' : `${usd(plan.remainingUsd)} left`}
        />
        <Metric label="At this schedule" value={usd(plan.estimatedMonthlyUsd)} hint="estimated per month" />
        <Metric label="Due now" value={dueCount} hint={plan.paused ? 'paused' : 'runs within 15 minutes'} />
      </MetricRow>

      <Panel>
        <PanelHeader
          info="Each task, how often it runs for this site and what it costs. Paid tasks start off, so nothing spends until you turn them on, except Improve marketing every day, which is what the agent is for and starts on (turn it off to save its cost). Recommended is what we suggest for results. Pause all stops everything."
          title="What the agent does on its own"
          description="Checked every 15 minutes. A task that has never run goes first."
          actions={
            <div className="flex flex-wrap items-center gap-2">
              <Button
                size="sm"
                variant="outline"
                className="h-7 text-xs"
                needs="admin"
                disabled={busy != null}
                onClick={() => save({ paused: !plan.paused }, plan.paused ? 'Automation resumed' : 'Automation paused')}
              >
                {plan.paused ? 'Resume' : 'Pause all'}
              </Button>
              <Button size="sm" className="h-7 text-xs" needs="approve" disabled={busy != null || !dueCount} onClick={runNow}>
                {busy === 'run' ? <Loader2 className="size-3 animate-spin" /> : <Play className="size-3" />}
                Run what is due
              </Button>
            </div>
          }
        />
        <div className="divide-y">
          {tasks.map((task) => (
            <TaskRow
              key={task.id}
              task={task}
              busy={busy != null}
              onChange={(frequency) =>
                save({ schedules: { [task.id]: frequency } }, `${task.label}: ${frequency}`)
              }
            />
          ))}
        </div>
      </Panel>

      <Panel>
        <PanelHeader
          title="Spend cap"
          description="Across every paid task in a calendar month. A run that would cross the line does not start."
        />
        <div className="flex flex-wrap items-end gap-3 p-4">
          <div className="space-y-1.5">
            <label htmlFor="budget" className="text-[13px] font-medium">
              Monthly cap (USD)
            </label>
            <Input
              id="budget"
              inputMode="decimal"
              placeholder="No cap"
              value={budgetDraft}
              disabled={busy != null}
              onChange={(event) => setBudgetDraft(event.target.value)}
              className="h-8 w-40 text-[13px]"
            />
          </div>
          <Button
            size="sm"
            className="h-8 text-xs"
            needs="admin"
            disabled={busy != null}
            onClick={() =>
              save(
                { monthlyBudgetUsd: budgetDraft.trim() === '' ? null : budgetDraft.trim() },
                budgetDraft.trim() === '' ? 'Cap removed' : `Cap set to $${budgetDraft.trim()}`,
              )
            }
          >
            Save cap
          </Button>
          <p className="min-w-0 flex-1 text-xs text-muted-foreground">
            Spend is summed from what providers actually charged — every draft and every sweep — not from an
            estimate. At the current schedule this site is on track for about {usd(plan.estimatedMonthlyUsd)} a
            month.
          </p>
        </div>
      </Panel>
    </>
  );
}

/** One task: what it does, how often, when it last ran, and why it will not run if it will not. */
function TaskRow({ task, busy, onChange }) {
  const off = task.frequency === 'off';
  const blocked = useBlockedReason('admin');
  return (
    <div className="grid gap-x-4 gap-y-2 p-4 sm:grid-cols-[1fr_auto]">
      <div className="min-w-0 space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[13px] font-medium">{task.label}</span>
          {task.costPerRun > 0 && (
            <span className="rounded bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-amber-700 dark:text-amber-400">
              about {usd(task.costPerRun)} a run
            </span>
          )}
          {task.due && !task.blocked && (
            <span className="rounded bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-emerald-700 dark:text-emerald-400">
              due
            </span>
          )}
        </div>
        <p className="text-xs text-muted-foreground">{task.description}</p>
        <p className="text-xs text-muted-foreground/80">{task.why}</p>
        {task.blocked && (
          <p className="flex items-center gap-1.5 text-xs text-amber-600 dark:text-amber-400">
            <AlertTriangle className="size-3 shrink-0" />
            Will not run: {task.blocked}
          </p>
        )}
      </div>

      <div className="flex items-center gap-3 sm:flex-col sm:items-end sm:gap-1">
        <Select value={task.frequency} disabled={busy || Boolean(blocked)} onValueChange={onChange}>
          <SelectTrigger size="sm" className="h-8 w-32 text-[13px]" title={blocked ?? undefined}>
            {/* The label alone: the item's "recommended" note would not fit the trigger */}
            <SelectValue>{frequencyLabel(task.frequency)}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            {FREQUENCIES.filter((frequency) => (task.frequencies ?? ['off', 'daily', 'weekly', 'monthly']).includes(frequency.value)).map((frequency) => (
              <SelectItem key={frequency.value} value={frequency.value}>
                {frequency.label}
                {frequency.value === advisedOf(task) && <span className="text-[11px] text-muted-foreground">recommended</span>}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <span className="whitespace-nowrap text-[11px] text-muted-foreground">
          {off ? 'not scheduled' : task.lastRunAt ? `last run ${timeAgo(task.lastRunAt)}` : 'never run yet'}
        </span>
        {task.frequency !== advisedOf(task) && (
          <span className="whitespace-nowrap text-[11px] text-muted-foreground/70">
            recommended: {frequencyLabel(advisedOf(task))}
          </span>
        )}
      </div>
    </div>
  );
}
