import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { AlertTriangle, CalendarDays, Loader2, Telescope, Wand2 } from 'lucide-react';
import { toast } from 'sonner';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { CampaignsPanel } from '@/components/marketing/CampaignsPanel';
import { IdeasPanel } from '@/components/marketing/IdeasPanel';
import { PlanCalendar, periodLabel } from '@/components/marketing/PlanCalendar';
import { ResearchPanel } from '@/components/marketing/ResearchPanel';
import { NoSites, SiteSelect, useMarketingSite } from '@/components/marketing/useMarketingSite';
import { Panel, PageTitle, Loading } from '@/components/shell';
import { EmptyState } from '@/components/shared';
import { api } from '@/lib/api';
import { useDataChanged } from '@/lib/assistant';

/**
 * Marketing agent, phase 2: research and planning.
 *
 * Research ranks what to post about; the planner turns it into ideas and a calendar; a person edits
 * and accepts the plan. Nothing on this screen writes content or publishes it.
 */

const TABS = [
  { id: 'calendar', label: 'Calendar' },
  { id: 'ideas', label: 'Ideas' },
  { id: 'campaigns', label: 'Campaigns' },
  { id: 'research', label: 'Research' },
];

const WEEK_CHOICES = [1, 2, 4];

export function MarketingPlanPage() {
  const { siteId, sites, empty } = useMarketingSite('plan');
  if (empty) {
    return (
      <>
        <PageTitle title="Plan" />
        <NoSites />
      </>
    );
  }
  if (!siteId) return <Loading label="Loading the plan…" className="min-h-96" />;
  return <SitePlan key={siteId} siteId={siteId} sites={sites} />;
}

function SitePlan({ siteId, sites }) {
  const [params, setParams] = useSearchParams();
  const tab = TABS.some((entry) => entry.id === params.get('tab')) ? params.get('tab') : 'calendar';
  const setTab = (next) => setParams(next === 'calendar' ? {} : { tab: next }, { replace: true });
  const site = sites.find((entry) => entry.id === siteId);

  const [plans, setPlans] = useState(null);
  const [options, setOptions] = useState(null);
  const [planId, setPlanId] = useState(null);
  const [view, setView] = useState(null);
  const [ideas, setIdeas] = useState([]);
  const [campaigns, setCampaigns] = useState([]);
  const [runs, setRuns] = useState([]);
  const [trendsConfigured, setTrendsConfigured] = useState(false);
  const [runId, setRunId] = useState(null);
  const [run, setRun] = useState(null);
  const [weeks, setWeeks] = useState(1);
  // A theme or direction for the whole plan ("Forest + Pet"): every idea, piece and picture follows it
  const [theme, setTheme] = useState('');
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);

  /** Reloads everything; keeps the selected plan unless it is gone, then picks the newest live one. */
  const load = useCallback(
    async ({ select = null } = {}) => {
      try {
        const [planData, ideaList, campaignList, research] = await Promise.all([
          api.plans(siteId),
          api.marketingIdeas(siteId),
          api.campaigns(siteId),
          api.researchRuns(siteId),
        ]);
        setPlans(planData.plans);
        setOptions(planData.options);
        setIdeas(ideaList);
        setCampaigns(campaignList);
        setRuns(research.runs);
        setTrendsConfigured(research.trendsConfigured);
        setRunId((current) => (current && research.runs.some((entry) => entry.id === current) ? current : research.runs[0]?.id ?? null));
        setPlanId((current) => {
          const wanted = select ?? current;
          if (wanted && planData.plans.some((plan) => plan.id === wanted)) return wanted;
          return (planData.plans.find((plan) => plan.status !== 'archived') ?? planData.plans[0])?.id ?? null;
        });
        setError(null);
      } catch (err) {
        setError(err.message);
      }
    },
    [siteId],
  );

  useEffect(() => {
    load();
  }, [load]);
  // A plan the assistant made or accepted, or posts it wrote, show at once
  useDataChanged(['plan', 'content'], () => load());

  const loadPlan = useCallback(async () => {
    if (!planId) return setView(null);
    try {
      setView(await api.plan(siteId, planId));
    } catch (err) {
      toast.error(err.message);
    }
  }, [siteId, planId]);

  useEffect(() => {
    loadPlan();
  }, [loadPlan, plans]);

  useEffect(() => {
    if (!runId) return setRun(null);
    api.researchRun(siteId, runId).then(setRun).catch((err) => toast.error(err.message));
  }, [siteId, runId]);

  const research = async () => {
    setBusy('research');
    try {
      const result = await api.runResearch(siteId, { includeTrends: trendsConfigured });
      toast.success(`Found ${result.opportunityCount} opportunities${result.costUsd ? ` ($${result.costUsd.toFixed(3)})` : ''}`);
      await load();
      setRunId(result.id);
      setTab('research');
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(null);
    }
  };

  /** A new plan for the chosen number of weeks, or a replacement for the plan on screen. */
  const plan = async ({ replace = false } = {}) => {
    setBusy(replace ? 'regenerate' : 'plan');
    try {
      const body =
        replace && view
          ? { weekStart: view.plan.periodStart, weeks: Math.round((new Date(view.plan.periodEnd) - new Date(view.plan.periodStart)) / 6048e5) || 1, replace: true, theme: theme.trim() || view.plan.theme || null }
          : { weeks, theme: theme.trim() || null };
      const result = await api.generatePlan(siteId, body);
      toast.success(`Planned ${result.items.length} posts for ${periodLabel(result.plan)}`);
      for (const warning of result.plan.warnings ?? []) toast.warning(warning);
      await load({ select: result.plan.id });
      setTab('calendar');
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(null);
    }
  };

  const changed = async ({ deleted = false } = {}) => {
    await load(deleted ? {} : { select: planId });
    if (!deleted) await loadPlan();
  };

  const platforms = options ? Object.keys(options.platformFormats) : [];

  const title = (
    <PageTitle
      title="Plan"
      description={`${site?.name ?? ''} · research, ideas and a content calendar for a person to accept`}
      actions={
        <>
          <SiteSelect siteId={siteId} sites={sites} section="plan" />
          <Button
            size="sm"
            variant="outline"
            className="h-8"
            needs="write"
            disabled={Boolean(busy)}
            onClick={research}
            title={trendsConfigured ? 'Includes live trends from a search-grounded engine (about $0.01)' : 'Uses the platform\'s own data; free'}
          >
            {busy === 'research' ? <Loader2 className="size-3.5 animate-spin" /> : <Telescope className="size-3.5" />}
            Run research
          </Button>
          <Input
            aria-label="Theme for the plan (optional)"
            placeholder="Theme (optional), e.g. Forest + Pet"
            value={theme}
            maxLength={300}
            onChange={(event) => setTheme(event.target.value)}
            className="h-8 w-full text-[13px] sm:w-64"
          />
          <div className="flex items-center">
            <select
              aria-label="Weeks to plan"
              value={weeks}
              onChange={(event) => setWeeks(Number(event.target.value))}
              className="h-8 rounded-l-md border border-r-0 border-input bg-transparent px-2 text-[13px]"
            >
              {WEEK_CHOICES.map((count) => (
                <option key={count} value={count}>
                  {count} week{count === 1 ? '' : 's'}
                </option>
              ))}
            </select>
            <Button size="sm" className="h-8 rounded-l-none" needs="write" disabled={Boolean(busy)} onClick={() => plan()}>
              {busy === 'plan' ? <Loader2 className="size-3.5 animate-spin" /> : <Wand2 className="size-3.5" />}
              Plan
            </Button>
          </div>
        </>
      }
    />
  );

  if (error) {
    return (
      <>
        {title}
        <Alert variant="destructive">
          <AlertTriangle className="size-4" />
          <AlertTitle>Could not load the plan</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      </>
    );
  }
  if (!plans) {
    return (
      <>
        {title}
        <Loading label="Loading the plan…" className="min-h-96" />
      </>
    );
  }

  return (
    <div className="space-y-4">
      {title}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0 max-w-full overflow-x-auto overflow-y-hidden">
          <Tabs value={tab} onValueChange={setTab}>
            <TabsList className="h-8">
              {TABS.map((entry) => (
                <TabsTrigger key={entry.id} value={entry.id} className="text-[13px]">
                  {entry.label}
                  {entry.id === 'ideas' && ideas.filter((idea) => idea.status === 'backlog').length > 0 && (
                    <span className="ml-1 tabular-nums text-muted-foreground">({ideas.filter((idea) => idea.status === 'backlog').length})</span>
                  )}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
        </div>
        {tab === 'calendar' && plans.length > 0 && (
          <select
            aria-label="Plan"
            value={planId ?? ''}
            onChange={(event) => setPlanId(event.target.value)}
            className="h-8 max-w-full rounded-md border border-input bg-transparent px-2 text-[13px]"
          >
            {plans.map((entry) => (
              <option key={entry.id} value={entry.id}>
                {periodLabel(entry)} · {entry.status} · {entry.itemCount} posts
              </option>
            ))}
          </select>
        )}
      </div>

      {tab === 'calendar' &&
        (view && options ? (
          <PlanCalendar
            siteId={siteId}
            view={view}
            options={options}
            onChanged={changed}
            onRegenerate={() => plan({ replace: true })}
            regenerating={busy === 'regenerate'}
          />
        ) : plans.length ? (
          <Loading label="Loading the plan…" className="min-h-64" />
        ) : (
          <Panel>
            <div className="p-8">
              <EmptyState
                icon={CalendarDays}
                title="No plan yet"
                description="Choose how many weeks and press Plan. The research agent runs first if there is no recent research."
              />
            </div>
          </Panel>
        ))}
      {tab === 'ideas' && <IdeasPanel siteId={siteId} ideas={ideas} platforms={platforms} onChanged={changed} />}
      {tab === 'campaigns' && <CampaignsPanel siteId={siteId} campaigns={campaigns} onChanged={changed} />}
      {tab === 'research' && <ResearchPanel run={run} runs={runs} onSelectRun={setRunId} trendsConfigured={trendsConfigured} />}
    </div>
  );
}
