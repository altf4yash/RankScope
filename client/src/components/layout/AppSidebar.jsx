import { useEffect, useState } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import {
  BookOpen,
  Bot,
  ChevronDown,
  FileSearch,
  Globe,
  History,
  CalendarDays,
  FileText,
  Gauge,
  LayoutDashboard,
  Megaphone,
  Radar,
  Send,
  ClipboardList,
  Network,
  PhoneCall,
  MessageSquareText,
  Settings2,
  Swords,
  Wand2,
  UserRoundPlus,
  Link2,
  Workflow,
  Telescope,
  TrendingUp,
} from 'lucide-react';
import { BrandLockup } from '@/components/layout/BrandLockup';
import { useAuth } from '@/lib/auth';
import { FEATURES } from '@/lib/features';
import { helpForPath } from '@/lib/help';
import { cn } from '@/lib/utils';

/**
 * Product navigation.
 *
 * Deliberately dense: 12–13px labels, 28px rows, small icons. A sidebar is a map, not a landing page,
 * and every pixel it takes is one the data does not get.
 */

// One group per module (lib/modules.js): a person sees the groups of the modules they can use, nothing else
const NAV = [
  {
    label: 'Workspace',
    items: [
      { to: '/', label: 'Dashboard', icon: LayoutDashboard, end: true, module: 'seo' },
      { to: '/report', label: 'Agent report', icon: ClipboardList, module: null },
      { to: '/sites', label: 'Sites', icon: Globe, module: 'seo' },
    ],
  },
  {
    label: 'SEO, AEO & GEO',
    module: 'seo',
    items: [
      { to: '/search', label: 'Search performance', icon: TrendingUp },
      { to: '/seo', label: 'SEO', icon: FileSearch },
      { to: '/aeo-geo', label: 'AEO & GEO', icon: Telescope },
      { to: '/ai', label: 'AI Insights', icon: Bot },
      { to: '/visibility', label: 'AI visibility', icon: Radar },
      { to: '/competitors', label: 'Competitors', icon: Swords },
      { to: '/offpage', label: 'Off-page SEO', icon: Network },
      { to: '/pipeline', label: 'Content pipeline', icon: Workflow },
      { to: '/crawls', label: 'Crawls', icon: History },
    ],
  },
  {
    // The AI marketing agent: brand, plan, content (approved in its dialog) and publishing.
    // `match` because all live under /marketing/:siteId/…, which NavLink's prefix rule cannot tell apart
    label: 'Digital marketing',
    module: 'marketing',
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
  {
    label: 'AI calling',
    module: 'calling',
    items: [{ to: '/calling', label: 'Calls & agent', icon: PhoneCall, feature: 'calling' }],
  },
  {
    label: 'Messaging',
    module: 'messaging',
    items: [{ to: '/messaging', label: 'WhatsApp & SMS', icon: MessageSquareText }],
  },
];

function NavItem({ to, label, icon: Icon, end, match, onNavigate, collapsed = false }) {
  const { pathname } = useLocation();
  const active = (isActive) => (match ? match.test(pathname) : isActive);
  const help = helpForPath(to);
  return (
    <NavLink
      // The browser's own delayed hint, from the same help text as the page titles. Collapsed, the icon is all
      // that shows, so the hint leads with the screen's name
      title={collapsed ? [label, help].filter(Boolean).join(': ') : help ?? undefined}
      aria-label={collapsed ? label : undefined}
      to={to}
      end={end}
      onClick={onNavigate}
      className={({ isActive: routeActive }) =>
        cn(
          'group relative flex h-8 items-center gap-2.5 rounded-md px-2.5 text-[13px] font-medium transition-colors',
          collapsed && 'justify-center px-0',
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
          {!collapsed && <span className="truncate">{label}</span>}
        </>
      )}
    </NavLink>
  );
}

/** Is this item the screen you are on? The same rule NavLink uses, plus an item's own `match`. Pure. */
const itemActive = (item, pathname) =>
  item.match ? item.match.test(pathname) : item.end ? pathname === item.to : pathname === item.to || pathname.startsWith(`${item.to}/`);

// The module groups a person opened or closed, per browser. Storage can be blocked (private window): then defaults
const OPEN_GROUPS_KEY = 'rankscope.sidebarGroups';
function readOpenGroups() {
  try {
    const saved = JSON.parse(localStorage.getItem(OPEN_GROUPS_KEY) ?? '{}');
    return saved && typeof saved === 'object' ? saved : {};
  } catch {
    return {};
  }
}

/** `collapsed` (desktop only, toggled from the top bar): icons alone, each named in its hint. */
export function AppSidebar({ onNavigate, collapsed = false }) {
  const { can, appMode } = useAuth();
  const { pathname } = useLocation();
  // Which module groups are open: a person's own choice, kept in this browser; unset = open only where you are
  const [openGroups, setOpenGroups] = useState(readOpenGroups);
  const toggleGroup = (label, open) =>
    setOpenGroups((current) => {
      const next = { ...current, [label]: open };
      try {
        localStorage.setItem(OPEN_GROUPS_KEY, JSON.stringify(next));
      } catch {
        // kept for this visit only
      }
      return next;
    });
  // An item shows when its feature is on and the person can view its module (an item takes its group's module)
  const groups = NAV.map((group) => ({
    ...group,
    items: group.items.filter((item) => (!item.feature || FEATURES[item.feature]) && can('read', item.module === undefined ? group.module : item.module)),
  })).filter((group) => group.items.length);

  // Going to a screen (a link, the assistant, the back button) opens its group if it was folded away
  const currentGroup = groups.find((group) => group.module && group.items.some((item) => itemActive(item, pathname)))?.label ?? null;
  useEffect(() => {
    if (currentGroup && openGroups[currentGroup] === false) toggleGroup(currentGroup, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentGroup]);
  return (
    <div className="flex h-full flex-col">
      <div className={cn('flex h-14 items-center gap-2.5', collapsed ? 'justify-center px-2' : 'px-4')}>
        <BrandLockup compact={collapsed} />
      </div>

      <nav className={cn('flex-1 overflow-y-auto overflow-x-hidden px-2 pb-4', collapsed ? 'space-y-3' : 'space-y-3')}>
        {groups.map((group) => {
          // A module's group of several screens folds away under its name; the one you are in opens by itself
          const foldable = !collapsed && Boolean(group.module) && group.items.length > 1;
          const here = group.items.some((item) => itemActive(item, pathname));
          const open = !foldable || (openGroups[group.label] ?? here);
          return (
            <div key={group.label} className="space-y-0.5">
              {collapsed ? (
                // A line between groups keeps the map readable without the words
                <div role="separator" aria-label={group.label} className="mx-2 mb-2 border-t" />
              ) : foldable ? (
                <button
                  type="button"
                  onClick={() => toggleGroup(group.label, !open)}
                  aria-expanded={open}
                  className="flex w-full items-center justify-between rounded-md px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground/70 transition-colors hover:bg-muted/60 hover:text-foreground"
                >
                  <span className="flex items-center gap-1.5">
                    {group.label}
                    {/* Folded while one of its screens is open: a dot says where you are */}
                    {!open && here && <span className="size-1.5 rounded-full bg-primary" />}
                  </span>
                  <ChevronDown className={cn('size-3.5 transition-transform', !open && '-rotate-90')} />
                </button>
              ) : (
                <p className="px-2.5 pb-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground/60">
                  {group.label}
                </p>
              )}
              {open && group.items.map((item) => (
                <NavItem key={item.to} {...item} onNavigate={onNavigate} collapsed={collapsed} />
              ))}
            </div>
          );
        })}
      </nav>

      {/* Pinned below the scrolling nav so it is always one click away; "New crawl" lives in the top bar.
          One Settings for everything: automation, the SEO/marketing/AI keys and users are its sections */}
      <div className="space-y-0.5 border-t p-2">
        <NavItem to="/docs" label="Help center" icon={BookOpen} onNavigate={onNavigate} collapsed={collapsed} />
        {/* Keys, people, sites and automation are the workspace's: super admins only when sign-in is the app's */}
        {(!appMode || can('admin')) && <NavItem to="/settings" label="Settings" icon={Settings2} onNavigate={onNavigate} collapsed={collapsed} match={/^\/(settings|app-settings|users)(\/|$)/} />}
      </div>
    </div>
  );
}
