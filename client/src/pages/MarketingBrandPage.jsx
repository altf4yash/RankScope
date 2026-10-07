import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { AlertTriangle, Loader2, Wand2 } from 'lucide-react';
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

/**
 * Marketing agent, phase 1: the brand.
 *
 * Everything the marketing agents will know about one business — how it sounds, what it sells, who
 * it sells to, what marketing is for, what it must never say — next to the evidence the platform
 * already holds about it. Planning, content and approvals build on this in later phases.
 */

const TABS = [
  { id: 'overview', label: 'Overview' },
  { id: 'profile', label: 'Profile & voice' },
  { id: 'offerings', label: 'Offerings' },
  { id: 'audience', label: 'Audience' },
  { id: 'facts', label: 'Facts' },
  { id: 'kit', label: 'Brand kit' },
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
    if (sectionId === 'competitors') navigate(`/competitors/${siteId}`);
    else setTab(SECTION_TAB[sectionId] ?? 'profile');
  };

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

  return (
    <div className="space-y-4">
      {title}

      <CompletenessPanel completeness={brand.completeness} onJump={jump} />

      <div className="max-w-full overflow-x-auto overflow-y-hidden">
        <Tabs value={tab} onValueChange={setTab}>
          <TabsList className="h-8">
            {TABS.map((entry) => (
              <TabsTrigger key={entry.id} value={entry.id} className="text-[13px]">
                {entry.label}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
      </div>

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
