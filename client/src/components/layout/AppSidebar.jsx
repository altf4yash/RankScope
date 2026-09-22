import { NavLink } from 'react-router-dom';
import {
  Bot,
  FileSearch,
  History,
  LayoutDashboard,
  PenLine,
  Plus,
  ScanSearch,
  Sparkles,
  Telescope,
} from 'lucide-react';
import { cn } from '@/lib/utils';

const WORKSPACE_NAV = [
  { to: '/', label: 'Dashboard', icon: LayoutDashboard, end: true },
  { to: '/crawl/new', label: 'New Crawl', icon: Plus },
  { to: '/crawls', label: 'Crawl History', icon: History },
];

const ANALYSIS_NAV = [
  { to: '/seo', label: 'SEO Audit', icon: FileSearch },
  { to: '/aeo-geo', label: 'AEO & GEO', icon: Telescope },
];

const ROADMAP_NAV = [
  { to: '/soon/ai-insights', label: 'AI Insights', icon: Bot, phase: 4 },
  { to: '/soon/content', label: 'Content Studio', icon: PenLine, phase: 5 },
];

function NavItem({ to, label, icon: Icon, end, badge, onNavigate }) {
  return (
    <NavLink
      to={to}
      end={end}
      onClick={onNavigate}
      className={({ isActive }) =>
        cn(
          'group flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors',
          isActive
            ? 'bg-sidebar-accent text-sidebar-accent-foreground'
            : 'text-muted-foreground hover:bg-muted hover:text-foreground',
        )
      }
    >
      <Icon className="size-4 shrink-0" />
      <span className="flex-1 truncate">{label}</span>
      {badge}
    </NavLink>
  );
}

export function AppSidebar({ onNavigate }) {
  return (
    <div className="flex h-full flex-col">
      <div className="flex h-16 items-center gap-2.5 border-b px-5">
        <div className="flex size-8 items-center justify-center rounded-lg bg-primary text-primary-foreground shadow-sm">
          <ScanSearch className="size-4.5" />
        </div>
        <div className="leading-tight">
          <div className="text-sm font-semibold tracking-tight">RankScope</div>
          <div className="text-[11px] text-muted-foreground">SEO · AEO · GEO Agent</div>
        </div>
      </div>

      <nav className="flex-1 space-y-6 overflow-y-auto px-3 py-5">
        <div className="space-y-1">
          <p className="px-3 pb-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground/70">
            Workspace
          </p>
          {WORKSPACE_NAV.map((item) => (
            <NavItem key={item.to} {...item} onNavigate={onNavigate} />
          ))}
        </div>

        <div className="space-y-1">
          <p className="px-3 pb-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground/70">
            Analysis
          </p>
          {ANALYSIS_NAV.map((item) => (
            <NavItem key={item.to} {...item} onNavigate={onNavigate} />
          ))}
          {ROADMAP_NAV.map((item) => (
            <NavItem
              key={item.to}
              {...item}
              onNavigate={onNavigate}
              badge={
                <span className="rounded-md bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                  P{item.phase}
                </span>
              }
            />
          ))}
        </div>
      </nav>

      <div className="m-3 rounded-xl border bg-gradient-to-br from-primary/10 via-primary/5 to-transparent p-4">
        <div className="flex items-center gap-2 text-sm font-semibold">
          <Sparkles className="size-4 text-primary" />
          Phase 3 · AEO & GEO
        </div>
        <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
          Every crawl now gets SEO, AEO and GEO scores. AI insights and content generation ship next.
        </p>
      </div>
    </div>
  );
}
