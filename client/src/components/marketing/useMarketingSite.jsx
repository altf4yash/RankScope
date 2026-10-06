import { useEffect } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { Megaphone } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { EmptyState } from '@/components/shared';
import { useSites } from '@/hooks/useSites';

/**
 * Which site a marketing screen is showing. Every marketing screen is per site (one site is one
 * business), and they share one remembered choice, so moving from Brand to Plan keeps the business.
 */

const LAST_SITE_KEY = 'rankscope.marketing.site';

const remember = (id) => {
  try {
    localStorage.setItem(LAST_SITE_KEY, id);
  } catch {
    // Storage blocked: remembering the site is only a convenience
  }
};

const recall = () => {
  try {
    return localStorage.getItem(LAST_SITE_KEY);
  } catch {
    return null;
  }
};

/**
 * @param {string} section 'brand' | 'plan' | 'content' | 'publishing' — the URL segment after the site id
 * @returns {{ siteId, site, sites, empty: boolean }}
 */
export function useMarketingSite(section) {
  const { siteId } = useParams();
  const navigate = useNavigate();
  const { search } = useLocation();
  const { sites } = useSites();

  useEffect(() => {
    if (siteId) {
      remember(siteId);
      return;
    }
    if (!sites?.length) return;
    const pick = sites.find((site) => site.id === recall()) ?? sites[0];
    // The query survives the redirect: an OAuth callback lands here with `?error=` for the screen to show
    navigate(`/marketing/${pick.id}/${section}${search}`, { replace: true });
  }, [siteId, sites, navigate, section, search]);

  return {
    siteId,
    site: sites?.find((site) => site.id === siteId) ?? null,
    sites: sites ?? [],
    empty: Boolean(sites && !sites.length),
  };
}

export function NoSites() {
  return (
    <EmptyState
      icon={Megaphone}
      title="No sites yet"
      description="Add a site first; each site is one business with its own brand and plan."
      action={
        <Button asChild needs="admin" size="sm">
          <Link to="/sites">Add a site</Link>
        </Button>
      }
    />
  );
}

export function SiteSelect({ siteId, sites, section }) {
  const navigate = useNavigate();
  if (sites.length < 2) return null;
  return (
    <Select value={siteId} onValueChange={(id) => navigate(`/marketing/${id}/${section}`)}>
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
  );
}
