import { NavLink, useLocation } from 'react-router-dom';
import {
  Bot,
  FileSearch,
  Globe,
  History,
  CalendarDays,
  FileText,
  Gauge,
  LayoutDashboard,
  Megaphone,
  Radar,
  ScanSearch,
  Send,
  ClipboardList,
  Network,
  PhoneCall,
  Settings2,
  Swords,
  Wand2,
  UserRoundPlus,
  Link2,
  Workflow,
  Telescope,
  TrendingUp,
} from 'lucide-react';
import { FEATURES } from '@/lib/features';
import { helpForPath } from '@/lib/help';
import { cn } from '@/lib/utils';

/**
 * Product navigation.
 *
 * Deliberately dense: 12–13px labels, 28px rows, small icons. A sidebar is a map, not a landing page,
 * and every pixel it takes is one the data does not get.
 */

const NAV = [
  {
    label: 'Workspace',
    items: [
      { to: '/', label: 'Dashboard', icon: LayoutDashboard, end: true },
      { to: '/report', label: 'Agent report', icon: ClipboardList },
      { to: '/sites', label: 'Sites', icon: Globe },
      { to: '/search', label: 'Search performance', icon: TrendingUp },
      { to: '/visibility', label: 'AI visibility', icon: Radar },
      { to: '/competitors', label: 'Competitors', icon: Swords },
      { to: '/offpage', label: 'Off-page SEO', icon: Network },
      { to: '/calling', label: 'AI calling', icon: PhoneCall, feature: 'calling' },
      { to: '/crawls', label: 'Crawls', icon: History },
    ],
  },
  {
    label: 'Analysis',
    items: [
      { to: '/seo', label: 'SEO', icon: FileSearch },
      { to: '/aeo-geo', label: 'AEO & GEO', icon: Telescope },
      { to: '/ai', label: 'AI Insights', icon: Bot },
    ],
  },
  {
    label: 'Create',
    items: [
      { to: '/pipeline', label: 'Content pipeline', icon: Workflow },
    ],
  },
  {
    // The AI marketing agent: brand, plan, content (approved in its dialog) and publishing.
    // `match` because all live under /marketing/:siteId/…, which NavLink's prefix rule cannot tell apart
    label: 'Marketing',
    items: [
      { to: '/marketing/brand', label: 'Brand', icon: Megaphone, match: /^\/marketing(\/brand|\/(?!(plan|content|publishing|performance|tools|leads|links)\/?$)[^/]+(\/brand)?)?\/?$/ },
      { to: '/marketing/plan', label: 'Plan', icon: CalendarDays, match: /^\/marketing(\/[^/]+)?\/plan\/?$/ },
      { to: '/marketing/content', label: 'Content', icon: FileText, match: /^\/marketing(\/[^/]+)?\/content\/?$/ },
      { to: '/marketing/publishing', label: 'Publishing', icon: Send, match: /^\/marketing(\/[^/]+)?\/publishing\/?$/ },
      { to: '/marketing/performance', label: 'Performance', icon: Gauge, match: /^\/marketing(\/[^/]+)?\/performance\/?$/ },
      { to: '/marketing/tools', label: 'Tools', icon: Wand2, match: /^\/marketing(\/[^/]+)?\/tools\/?$/ },
      { to: '/marketing/leads', label: 'Leads', icon: UserRoundPlus, match: /^\/marketing(\/[^/]+)?\/leads\/?$/ },
      { to: '/marketing/links', label: 'Links', icon: Link2, match: /^\/marketing(\/[^/]+)?\/links\/?$/ },
    ],
  },
];

function NavItem({ to, label, icon: Icon, end, match, onNavigate }) {
  const { pathname } = useLocation();
  const active = (isActive) => (match ? match.test(pathname) : isActive);
  return (
    <NavLink
      // The browser's own delayed hint, from the same help text as the page titles
      title={helpForPath(to) ?? undefined}
      to={to}
      end={end}
      onClick={onNavigate}
      className={({ isActive: routeActive }) =>
        cn(
          'group relative flex h-8 items-center gap-2.5 rounded-md px-2.5 text-[13px] font-medium transition-colors',
          active(routeActive)
            ? 'bg-sidebar-accent text-sidebar-accent-foreground'
            : 'text-muted-foreground hover:bg-muted/60 hover:text-foreground',
        )
      }
    >
      {({ isActive }) => (
        <>
          {/* A 2px rail reads as "you are here" without the weight of a filled pill */}
          <span
            className={cn(
              'absolute left-0 h-4 w-0.5 rounded-r-full bg-primary transition-opacity',
              active(isActive) ? 'opacity-100' : 'opacity-0',
            )}
          />
          <Icon className="size-4 shrink-0" />
          <span className="truncate">{label}</span>
        </>
      )}
    </NavLink>
  );
}

export function AppSidebar({ onNavigate }) {
  return (
    <div className="flex h-full flex-col">
      <div className="flex h-14 items-center gap-2.5 px-4">
        <div className="flex size-7 items-center justify-center rounded-md bg-primary text-primary-foreground">
          <ScanSearch className="size-4" />
        </div>
        <div className="min-w-0 leading-tight">
          <div className="truncate text-[13px] font-semibold tracking-tight">RankScope</div>
          <div className="truncate text-[10px] uppercase tracking-wider text-muted-foreground">SEO · AEO · GEO</div>
        </div>
      </div>

      <nav className="flex-1 space-y-5 overflow-y-auto px-2 pb-4">
        {NAV.map((group) => (
          <div key={group.label} className="space-y-0.5">
            <p className="px-2.5 pb-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground/60">
              {group.label}
            </p>
            {group.items.filter((item) => !item.feature || FEATURES[item.feature]).map((item) => (
              <NavItem key={item.to} {...item} onNavigate={onNavigate} />
            ))}
          </div>
        ))}
      </nav>

      {/* Pinned below the scrolling nav so it is always one click away; "New crawl" lives in the top bar.
          One Settings for everything: automation, the SEO/marketing/AI keys and users are its sections */}
      <div className="space-y-0.5 border-t p-2">
        <NavItem to="/settings" label="Settings" icon={Settings2} onNavigate={onNavigate} match={/^\/(settings|app-settings|users)(\/|$)/} />
      </div>
    </div>
  );
}
