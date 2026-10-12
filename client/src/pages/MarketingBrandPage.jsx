import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { AlertTriangle, BadgeCheck, Loader2, ShieldAlert, Wand2 } from 'lucide-react';
import { toast } from 'sonner';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { BrandKitPanel } from '@/components/marketing/BrandKitPanel';
import { BrandOverview, CompletenessPanel } from '@/components/marketing/BrandOverview';
import { FactsPanel } from '@/components/marketing/FactsPanel';
import { OfferingsPanel, PersonasPanel } from '@/components/marketing/ListEditors';
import { ProfileForm } from '@/components/marketing/ProfileForm';
import { PageTitle } from '@/components/shell';
import { NoSites, SiteSelect, useMarketingSite } from '@/components/marketing/useMarketingSite';
import { api } from '@/lib/api';
import { cn } from '@/lib/utils';
import { reveal } from '@/lib/reveal';
import { useDataChanged } from '@/lib/assistant';

/**
 * Marketing agent, phase 1: the brand.
 *
 * Everything the marketing agents will know about one business — how it sounds, what it sells, who
 * it sells to, what marketing is for, what it must never say — next to the evidence the platform
 * already holds about it. Planning, content and approvals build on this in later phases.
 */

// Facts sit right after the overview: they are the one input only a person can give, and the agents
// state no licence number, phone or price without them
const TABS = [
  { id: 'overview', label: 'Overview', info: 'What the agents know about this business, next to the evidence the platform already holds (audit, Search Console, AI visibility, gaps).' },
  { id: 'facts', label: 'Facts', info: 'Licence numbers, phone, address, prices: facts the AI must never invent. Only verified facts reach the agents, so a post never states a number nobody checked.' },
  { id: 'profile', label: 'Profile & voice', info: 'What the business does, how it sounds, what marketing is for, where to post and the compliance rules. Every agent reads it.' },
  { id: 'offerings', label: 'Offerings', info: 'The products and services. The planner picks topics around them and the tools write offers from them.' },
  { id: 'audience', label: 'Audience', info: 'Customer personas: who buys, what they want and what stops them. Content and tools write for them.' },
  { id: 'kit', label: 'Brand kit', info: 'Colours, fonts, logo, voice and music the media agent uses to draw cards, slides and videos.' },
];

/** Which tab fixes each completeness item. */
const SECTION_TAB = {
  basics: 'profile',
  positioning: 'profile',
  voice: 'profile',
  objectives: 'profile',
  channels: 'profile',
  compliance: 'profile',
  offerings: 'offerings',
  audience: 'audience',
  facts: 'facts',
};

export function MarketingBrandPage() {
  const { siteId, sites, empty } = useMarketingSite('brand');
  if (empty) {
    return (
      <>
        <PageTitle title="Brand" />
        <NoSites />
      </>
    );
  }
  if (!siteId) return <Skeleton className="h-96 rounded-lg" />;
  return <SiteBrand key={siteId} siteId={siteId} sites={sites} />;
}

function SiteBrand({ siteId, sites }) {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const tab = TABS.some((entry) => entry.id === params.get('tab')) ? params.get('tab') : 'overview';
  const setTab = (next) => setParams(next === 'overview' ? {} : { tab: next }, { replace: true });

  const site = sites.find((entry) => entry.id === siteId);
  const [brand, setBrand] = useState(null);
  const [context, setContext] = useState(null);
  const [error, setError] = useState(null);
  const [suggestion, setSuggestion] = useState(null);
  const [suggesting, setSuggesting] = useState(false);
  // The section a completeness chip (or a link with ?section=) asked for, scrolled to once it renders
  const [focus, setFocus] = useState(() => (params.get('section') ? { id: params.get('section'), at: Date.now() } : null));

  const load = useCallback(async () => {
    try {
      setBrand(await api.marketingBrand(siteId));
      setError(null);
    } catch (err) {
      setError(err.message);
    }
  }, [siteId]);

  useEffect(() => {
    load();
  }, [siteId, load]);
  // A fact the assistant saved, or a profile text it changed, shows at once
  useDataChanged('brand', load);

  // The context is fetched when its tab is opened, and again after any change. (The audit trail is still
  // recorded on the server; its Activity tab is hidden while there is a single user.)
  useEffect(() => {
    if (tab === 'overview') api.brandContext(siteId).then(setContext).catch((err) => toast.error(err.message));
  }, [tab, siteId, brand]);

  /** Every mutation reloads the brand, which also refreshes completeness and the open tab's data. */
  const mutate = (action) => async (...args) => {
    const result = await action(...args);
    await load();
    return result;
  };

  const suggest = async () => {
    setSuggesting(true);
    try {
      const result = await api.suggestBrand(siteId);
      setSuggestion(result.suggestion);
      for (const warning of result.warnings ?? []) toast.warning(warning);
      toast.success(`Read ${result.pages.length} page${result.pages.length === 1 ? '' : 's'} — suggestions are on Profile, Offerings and Audience`);
      if (tab === 'overview') setTab('profile');
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSuggesting(false);
    }
  };

  const jump = (sectionId) => {
    if (sectionId === 'competitors') return navigate(`/competitors/${siteId}`);
    setTab(SECTION_TAB[sectionId] ?? 'profile');
    // A new object every click, so clicking the same chip twice scrolls again
    setFocus({ id: sectionId, at: Date.now() });
  };

  useEffect(() => {
    if (!focus || !brand) return undefined;
    // The tab comes from the URL, which updates a render later: wait until the right tab is showing
    if (tab !== (SECTION_TAB[focus.id] ?? 'profile')) return undefined;
    const frame = requestAnimationFrame(() => {
      const target = document.getElementById(`brand-section-${focus.id}`) ?? document.getElementById('brand-tab-content');
      setFocus(null);
      reveal(target, { focus: true, force: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [focus, brand, tab]);

  const title = (
    <PageTitle
      title="Brand"
      description={`${site?.name ?? ''} · what the marketing agents know about this business`}
      actions={
        <>
          <SiteSelect siteId={siteId} sites={sites} section="brand" />
          <Button
            size="sm"
            variant="outline"
            className="h-8"
            needs="write"
            disabled={suggesting}
            onClick={suggest}
            title="Read the home and about pages and suggest a profile. Nothing is saved until you save."
          >
            {suggesting ? <Loader2 className="size-3.5 animate-spin" /> : <Wand2 className="size-3.5" />}
            Draft from website
          </Button>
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
          <AlertTitle>Could not load the brand</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      </>
    );
  }
  if (!brand) {
    return (
      <>
        {title}
        <Skeleton className="h-96 rounded-lg" />
      </>
    );
  }

  const verified = brand.facts.filter((fact) => fact.verifiedAt).length;
  const unverified = brand.facts.length - verified;
  const factsState = verified === 0 ? 'none' : unverified > 0 ? 'unverified' : 'ok';
  const factsTip =
    factsState === 'none'
      ? 'No verified facts yet. The agents will not state a phone number, licence, address or price until a person adds and verifies it here.'
      : factsState === 'unverified'
        ? `${unverified} fact${unverified === 1 ? ' is' : 's are'} not verified, so the agents do not use ${unverified === 1 ? 'it' : 'them'} yet.`
        : TABS.find((entry) => entry.id === 'facts').info;

  return (
    <div className="space-y-4">
      {title}

      {factsState !== 'ok' && tab !== 'facts' && (
        <Alert className="border-red-500/50 bg-red-500/5 text-red-900 dark:text-red-200">
          <ShieldAlert className="size-4 !text-red-600 dark:!text-red-400" />
          <AlertTitle>{factsState === 'none' ? 'Add your verified facts first' : `${unverified} fact${unverified === 1 ? '' : 's'} waiting to be verified`}</AlertTitle>
          <AlertDescription className="flex flex-wrap items-center gap-x-3 gap-y-2 text-red-900/80 dark:text-red-200/80">
            <span>Phone, address, licence number, prices: the agents never invent these, so posts and listings leave them out until they are verified here.</span>
            <Button size="sm" variant="destructive" className="h-7" onClick={() => jump('facts')}>
              Open Facts
            </Button>
          </AlertDescription>
        </Alert>
      )}

      <CompletenessPanel completeness={brand.completeness} onJump={jump} />

      <div className="max-w-full overflow-x-auto overflow-y-hidden">
        <Tabs value={tab} onValueChange={setTab}>
          <TabsList className="h-8">
            {TABS.map((entry) => (
              <TabsTrigger
                key={entry.id}
                value={entry.id}
                className={cn('text-[13px]', entry.id === 'facts' && factsState !== 'ok' && 'font-semibold text-red-600 data-[state=active]:text-red-700 dark:text-red-400 dark:data-[state=active]:text-red-300')}
              >
                {entry.id === 'facts' && (factsState === 'ok' ? <BadgeCheck className="size-3.5 text-emerald-600 dark:text-emerald-400" /> : <ShieldAlert className="size-3.5" />)}
                {entry.label}
                {entry.id === 'facts' && factsState !== 'ok' && (
                  <span className="ml-0.5 rounded-full bg-red-600 px-1.5 text-[10px] font-semibold leading-4 text-white">{factsState === 'none' ? '!' : unverified}</span>
                )}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
      </div>

      <p className={cn('-mt-2 text-xs', tab === 'facts' && factsState !== 'ok' ? 'font-medium text-red-700 dark:text-red-300' : 'text-muted-foreground')}>
        {tab === 'facts' ? factsTip : TABS.find((entry) => entry.id === tab)?.info}
      </p>
      <div id="brand-tab-content" className="scroll-mt-24" />
      {tab === 'overview' && <BrandOverview context={context} siteId={siteId} />}
      {tab === 'profile' && (
        <ProfileForm
          profile={brand.profile}
          options={brand.options}
          suggestion={suggestion}
          onSave={mutate((patch) => api.updateBrandProfile(siteId, patch))}
        />
      )}
      {tab === 'offerings' && (
        <OfferingsPanel
          offerings={brand.offerings}
          categories={brand.options.categories}
          suggestions={suggestion?.offerings ?? []}
          onCreate={mutate((body) => api.createOffering(siteId, body))}
          onUpdate={mutate((id, body) => api.updateOffering(siteId, id, body))}
          onRemove={mutate((id) => api.removeOffering(siteId, id))}
        />
      )}
      {tab === 'audience' && (
        <PersonasPanel
          personas={brand.personas}
          platforms={brand.options.platforms}
          suggestions={suggestion?.personas ?? []}
          onCreate={mutate((body) => api.createPersona(siteId, body))}
          onUpdate={mutate((id, body) => api.updatePersona(siteId, id, body))}
          onRemove={mutate((id) => api.removePersona(siteId, id))}
        />
      )}
      {tab === 'kit' && <BrandKitPanel siteId={siteId} />}
      {tab === 'facts' && (
        <FactsPanel
          facts={brand.facts}
          onSave={mutate((key, body) => api.saveFact(siteId, key, body))}
          onRemove={mutate((key) => api.removeFact(siteId, key))}
        />
      )}
    </div>
  );
}
