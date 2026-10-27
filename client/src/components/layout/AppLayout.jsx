import { useEffect, useState } from 'react';
import { Link, Navigate, Outlet, useLocation } from 'react-router-dom';
import { ChevronRight, CircleHelp, KeyRound, Lock, LogOut, Menu, PanelLeftClose, PanelLeftOpen, Plus, UserRound, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { ChangePasswordDialog } from '@/components/auth/AuthScreens';
import { EmptyState } from '@/components/shared';
import { useAuth } from '@/lib/auth';
import { firstModule, LEVEL_NAMES, moduleForPath, moduleLabel, MODULES } from '@/lib/modules';
import { PageLabelProvider } from '@/components/shell';
import { api } from '@/lib/api';
import { docForPath } from '@/lib/docs';
import { cn } from '@/lib/utils';
import { AppSidebar } from './AppSidebar';
import { AssistantWidget } from '@/components/assistant/AssistantWidget';
import { AssistantProvider } from '@/lib/assistant';

/**
 * Application shell.
 *
 * The topbar carries where you are, not just a button: an empty bar with a call to action floating in
 * it is the clearest tell of a generated UI. Breadcrumbs come from the route table so every page gets
 * them without wiring anything.
 */

const CRUMBS = [
  { match: /^\/$/, trail: ['Dashboard'] },
  { match: /^\/sites$/, trail: ['Sites'] },
  { match: /^\/sites\/[^/]+$/, trail: ['Sites', 'Site'] },
  { match: /^\/search(\/[^/]+)?$/, trail: ['Search performance'] },
  { match: /^\/visibility(\/[^/]+)?$/, trail: ['AI visibility'] },
  { match: /^\/crawls$/, trail: ['Crawls'] },
  { match: /^\/crawls\/[^/]+$/, trail: ['Crawls', 'Crawl'] },
  { match: /^\/crawls\/[^/]+\/pages\/[^/]+$/, trail: ['Crawls', 'Crawl', 'Page'] },
  { match: /^\/crawl\/new$/, trail: ['New crawl'] },
  { match: /^\/seo$/, trail: ['Analysis', 'SEO'] },
  { match: /^\/aeo-geo$/, trail: ['Analysis', 'AEO & GEO'] },
  { match: /^\/ai$/, trail: ['Analysis', 'AI Insights'] },
  { match: /^\/marketing(\/[^/]+)?\/plan$/, trail: ['Marketing', 'Plan'] },
  { match: /^\/marketing(\/[^/]+)?\/content$/, trail: ['Marketing', 'Content'] },
  { match: /^\/marketing(\/[^/]+)?\/publishing$/, trail: ['Marketing', 'Publishing'] },
  { match: /^\/marketing(\/[^/]+)?\/performance$/, trail: ['Marketing', 'Performance'] },
  { match: /^\/marketing(\/[^/]+)?\/tools$/, trail: ['Marketing', 'Tools'] },
  { match: /^\/marketing(\/[^/]+)?\/leads$/, trail: ['Marketing', 'Leads'] },
  { match: /^\/marketing(\/[^/]+)?\/links$/, trail: ['Marketing', 'Links'] },
  { match: /^\/marketing(\/[^/]+(\/brand)?)?$/, trail: ['Marketing', 'Brand'] },
  { match: /^\/docs\/[^/]+$/, trail: ['Help center', 'Guide'] },
];

function Breadcrumbs({ pathname, pageLabel }) {
  const entry = CRUMBS.find(({ match }) => match.test(pathname));
  if (!entry) return null;

  // A single crumb would just repeat the page's own heading, so the topbar stays empty on top-level pages
  if (entry.trail.length < 2) return null;

  // The page knows what it is showing; the route only knows it is "a site"
  const trail = pageLabel ? [...entry.trail.slice(0, -1), pageLabel] : entry.trail;

  return (
    <nav className="flex min-w-0 items-center gap-1 text-[13px]" aria-label="Breadcrumb">
      {trail.map((crumb, index) => (
        <span key={`${crumb}-${index}`} className="flex min-w-0 items-center gap-1">
          {index > 0 && <ChevronRight className="size-3.5 shrink-0 text-muted-foreground/50" />}
          {index < trail.length - 1 ? (
            <Link to={CRUMB_LINKS[crumb] ?? '#'} className="truncate text-muted-foreground hover:text-foreground">
              {crumb}
            </Link>
          ) : (
            <span className="truncate font-medium">{crumb}</span>
          )}
        </span>
      ))}
    </nav>
  );
}

/** Parent crumbs that are real destinations. Anything absent renders as plain text. */
const CRUMB_LINKS = {
  Sites: '/sites',
  Crawls: '/crawls',
  'Help center': '/docs',
};

/** "?" opens the guide for the screen you are on (the help center itself when a screen has none). */
function HelpButton({ pathname }) {
  if (/^\/docs(\/|$)/.test(pathname)) return null;
  const doc = docForPath(pathname);
  return (
    <Button asChild variant="ghost" size="icon" className="size-7 text-muted-foreground">
      <Link to={doc ? `/docs/${doc.slug}` : '/docs'} aria-label={doc ? `Guide: ${doc.title}` : 'Help center'} title={doc ? 'Open the guide for this screen' : 'Help center'}>
        <CircleHelp className="size-4" />
      </Link>
    </Button>
  );
}

/**
 * Who the app thinks you are. Approvals and the audit trail are recorded against this name, so it is
 * shown rather than assumed. With sign-in inside the app it is also where you sign out (passwords are
 * managed on the Users page); in the proxy modes "anonymous" means the proxy is not passing a username through.
 */
function CurrentUser() {
  const { actor, appMode, signOut } = useAuth();
  const [changing, setChanging] = useState(false);

  if (!actor) return null;
  const named = actor.type === 'user';
  if (!appMode) {
    return (
      <span
        className="hidden max-w-40 items-center gap-1.5 text-xs text-muted-foreground sm:flex"
        title={named ? 'Approvals and changes are recorded under this name' : 'No username from the proxy: changes are recorded as anonymous'}
      >
        <UserRound className="size-3.5 shrink-0" />
        <span className="truncate">{named ? actor.name : 'anonymous'}</span>
      </span>
    );
  }
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="sm" className="h-8 max-w-44 gap-1.5 px-2 text-xs text-muted-foreground">
            <UserRound className="size-3.5 shrink-0" />
            <span className="truncate">{actor.name}</span>
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-60">
          <DropdownMenuLabel className="space-y-0.5">
            <div className="truncate text-sm">{actor.name}</div>
            <div className="text-xs font-normal text-muted-foreground">{accessSummary(actor.access)}</div>
          </DropdownMenuLabel>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => setChanging(true)}>
            <KeyRound className="size-3.5" /> Change password
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => signOut()}>
            <LogOut className="size-3.5" /> Sign out
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <ChangePasswordDialog open={changing} onClose={() => setChanging(false)} />
    </>
  );
}

/** "Super admin", or each module and its level ("AI calling: Edit · Digital marketing: View"). Pure. */
function accessSummary(access) {
  if (!access) return '';
  if (access.admin) return 'Super admin';
  const parts = MODULES.filter((module) => access.modules?.[module.id]).map((module) => `${module.label}: ${LEVEL_NAMES[access.modules[module.id]]}`);
  return parts.join(' · ') || 'No modules yet';
}

/**
 * A screen of a module the person cannot use: the landing page sends them to the first module they have,
 * any other says so plainly (the server refuses its data anyway).
 */
function ModuleGate({ pathname, children }) {
  const { appMode, access, can } = useAuth();
  const module = moduleForPath(pathname);
  if (!appMode || !module || can('read', module)) return children;
  const first = firstModule(access);
  if (pathname === '/' && first) return <Navigate to={first.home} replace />;
  return (
    <EmptyState
      icon={Lock}
      title={`No access to ${moduleLabel(module)}`}
      description={first ? `You can use ${MODULES.filter((entry) => entry.home && can('read', entry.id)).map((entry) => entry.label).join(', ')}. Ask a super admin if you need this too.` : 'You have not been given any module yet. Ask a super admin.'}
      action={first ? <Button asChild size="sm" variant="outline"><Link to={first.home}>Open {first.label}</Link></Button> : null}
    />
  );
}

function ApiStatus() {
  const [online, setOnline] = useState(null);

  useEffect(() => {
    let active = true;
    const check = () =>
      api
        .health()
        .then(() => active && setOnline(true))
        .catch(() => active && setOnline(false));
    check();
    const timer = setInterval(check, 15000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, []);

  // Quiet when healthy — a permanent green pill is visual noise that stops being read
  if (online !== false) {
    return (
      <span className="hidden items-center gap-1.5 text-xs text-muted-foreground sm:flex" title="API connected">
        <span className={cn('size-1.5 rounded-full', online === null ? 'bg-muted-foreground/40' : 'bg-emerald-500')} />
      </span>
    );
  }
  return (
    <span className="flex items-center gap-1.5 rounded-md bg-red-500/10 px-2 py-1 text-xs font-medium text-red-600 dark:text-red-400">
      <span className="size-1.5 rounded-full bg-red-500" />
      API offline
    </span>
  );
}

// The desktop sidebar's collapsed state, per browser. Storage can be blocked (private window): then it just resets
const COLLAPSED_KEY = 'rankscope.sidebarCollapsed';
function readCollapsed() {
  try {
    return localStorage.getItem(COLLAPSED_KEY) === '1';
  } catch {
    return false;
  }
}

export function AppLayout() {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(readCollapsed);
  const [pageLabel, setPageLabel] = useState(null);
  const location = useLocation();
  // "New crawl" is SEO's: shown on SEO screens only (not on marketing, calling or settings), to people who
  // can make changes there, and not on the new-crawl form itself
  const canCrawl = useAuth().can('write', 'seo')
    && moduleForPath(location.pathname) === 'seo'
    && location.pathname !== '/crawl/new';

  useEffect(() => setMobileOpen(false), [location.pathname]);

  const toggleCollapsed = () => {
    const next = !collapsed;
    setCollapsed(next);
    try {
      localStorage.setItem(COLLAPSED_KEY, next ? '1' : '0');
    } catch {
      // kept for this visit only
    }
  };

  return (
    <AssistantProvider>
      <div className="min-h-svh bg-background">
        <aside
          className={cn(
            'fixed inset-y-0 left-0 z-30 hidden border-r bg-sidebar transition-[width] duration-200 lg:block',
            collapsed ? 'w-14' : 'w-56',
          )}
        >
          <AppSidebar collapsed={collapsed} />
        </aside>

        {mobileOpen && (
          <div className="fixed inset-0 z-40 lg:hidden">
            <div className="absolute inset-0 bg-black/40" onClick={() => setMobileOpen(false)} />
            <aside className="absolute inset-y-0 left-0 w-64 border-r bg-sidebar shadow-xl">
              <Button
                variant="ghost"
                size="icon"
                className="absolute right-2 top-2.5 size-7"
                onClick={() => setMobileOpen(false)}
                aria-label="Close menu"
              >
                <X className="size-4" />
              </Button>
              <AppSidebar onNavigate={() => setMobileOpen(false)} />
            </aside>
          </div>
        )}

        <div className={cn('transition-[padding] duration-200', collapsed ? 'lg:pl-14' : 'lg:pl-56')}>
          <header className="sticky top-0 z-20 flex h-12 items-center gap-2 border-b bg-background/90 px-4 backdrop-blur sm:px-6">
            <Button
              variant="ghost"
              size="icon"
              className="size-7 lg:hidden"
              onClick={() => setMobileOpen(true)}
              aria-label="Open menu"
            >
              <Menu className="size-4" />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              className="hidden size-7 text-muted-foreground lg:inline-flex"
              onClick={toggleCollapsed}
              aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              aria-expanded={!collapsed}
            >
              {collapsed ? <PanelLeftOpen className="size-4" /> : <PanelLeftClose className="size-4" />}
            </Button>
            <Breadcrumbs pathname={location.pathname} pageLabel={pageLabel} />
            <div className="ml-auto flex items-center gap-2">
              <CurrentUser />
              <ApiStatus />
              <HelpButton pathname={location.pathname} />
              {canCrawl && (
                <Button asChild size="sm" className="h-7 text-[13px]">
                  <Link to="/crawl/new">
                    <Plus className="size-3.5" /> New crawl
                  </Link>
                </Button>
              )}
            </div>
          </header>

          {/* Wider and tighter than a centred marketing column: tables want the horizontal room. The bottom
              padding keeps a page's last button (a form's Save, bottom right) scrollable clear of the assistant's
              floating button (bottom-5, 48px tall); found on Calling → Settings, 2026-10-19 */}
          <main className="mx-auto w-full max-w-[1600px] px-4 pt-5 pb-24 sm:px-6">
            <PageLabelProvider value={setPageLabel}>
              <ModuleGate pathname={location.pathname}>
                <Outlet />
              </ModuleGate>
            </PageLabelProvider>
          </main>
        </div>
        {/* M11: the assistant, on every screen */}
        <AssistantWidget pageLabel={pageLabel} />
      </div>
    </AssistantProvider>
  );
}
