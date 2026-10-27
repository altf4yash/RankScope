import { createContext, useContext, useEffect } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Loader2, Search } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { InfoTip } from '@/components/InfoTip';
import { helpForPath, termHelp } from '@/lib/help';
import { cn } from '@/lib/utils';

/**
 * Denser layout primitives, in the idiom of data-heavy B2B tools (Apollo, Linear, Vercel) rather than
 * marketing pages.
 *
 * The rules this file encodes, because they are what separates a product UI from a generated one:
 *   * Data lives in tables, not in a grid of cards. Cards are for genuinely separate objects.
 *   * Rows are ~36px with 13px text, so a screen shows twenty things instead of five.
 *   * Colour is semantic only. Neutral by default; colour means a score, a state or a delta.
 *   * Numbers are tabular and right-aligned so columns of digits line up and scan vertically.
 *   * One primary action per screen, top right. Everything else is quiet.
 */

/**
 * Lets a page tell the shell what it is currently showing, so the topbar breadcrumb can read
 * "Sites › Tommy & Furry" instead of "Sites › Site". Without this the trailing crumb can only be a
 * generic label derived from the route, which is worse than no crumb at all.
 */
const PageLabelContext = createContext(() => {});

export function PageLabelProvider({ value, children }) {
  return <PageLabelContext.Provider value={value}>{children}</PageLabelContext.Provider>;
}

/**
 * Page title row. Tighter than a marketing header, and it carries the page's primary action. Its "i"
 * explains the screen: `info` if given, else the screen's entry in `lib/help.js` (`info={null}` for none).
 */
export function PageTitle({ title, description, actions, info }) {
  const setLabel = useContext(PageLabelContext);
  const { pathname } = useLocation();
  const help = info === undefined ? helpForPath(pathname) : info;

  useEffect(() => {
    setLabel(title);
    return () => setLabel(null);
  }, [setLabel, title]);

  return (
    <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
      <div className="min-w-0">
        <h1 className="flex min-w-0 items-center gap-2 text-[19px] font-semibold leading-tight tracking-tight">
          <span className="truncate">{title}</span>
          <InfoTip text={help} side="bottom" label={`About ${typeof title === 'string' ? title : 'this screen'}`} />
        </h1>
        {description && <p className="mt-1 max-w-2xl text-[13px] leading-relaxed text-muted-foreground">{description}</p>}
      </div>
      {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

/** Search + filters on the left, actions on the right. Sits directly above a table. */
export function Toolbar({ search, onSearch, placeholder = 'Search…', children, actions }) {
  return (
    <div className="mb-3 flex flex-wrap items-center gap-2">
      {onSearch && (
        <div className="relative w-full sm:w-64">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={search}
            onChange={(event) => onSearch(event.target.value)}
            placeholder={placeholder}
            className="h-8 pl-8 text-[13px]"
          />
        </div>
      )}
      {children}
      {actions && <div className="ml-auto flex items-center gap-2">{actions}</div>}
    </div>
  );
}

/** A bordered surface for a table. Replaces Card, which adds padding a table does not want. */
/**
 * What a screen or panel shows while its data loads: a spinner and what it is waiting for. A bare grey
 * skeleton block read as a blank page (2026-10-27). It fades in after a beat, so a quick load does not
 * flash it. `inset` drops the frame, for a loader inside a panel, a row or a dialog.
 */
export function Loading({ label = 'Loading…', inset = false, className }) {
  return (
    <div
      role="status"
      aria-live="polite"
      className={cn(
        'flex min-h-40 flex-col items-center justify-center gap-2.5 px-4 py-8 text-center animate-in fade-in duration-300 [animation-delay:150ms] [animation-fill-mode:backwards]',
        !inset && 'rounded-lg border bg-card',
        className,
      )}
    >
      <Loader2 className="size-5 animate-spin text-primary" />
      <span className="text-[13px] text-muted-foreground">{label}</span>
    </div>
  );
}

export function Panel({ className, children }) {
  return <div className={cn('overflow-hidden rounded-lg border bg-card', className)}>{children}</div>;
}

/** A panel's title row. A known term (`lib/help.js`) gets its "i"; `info` gives one, `info={null}` removes it. */
export function PanelHeader({ title, description, actions, info }) {
  const help = info === undefined ? termHelp(title) : info;
  return (
    <div className="flex items-center justify-between gap-3 border-b px-4 py-2.5">
      <div className="min-w-0">
        <h2 className="flex min-w-0 items-center gap-1.5 text-[13px] font-semibold">
          <span className="truncate">{title}</span>
          <InfoTip text={help} />
        </h2>
        {description && <p className="truncate text-xs text-muted-foreground">{description}</p>}
      </div>
      {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
    </div>
  );
}

/** Dense table primitives. `numeric` right-aligns and applies tabular figures. */
export function DataTable({ children, className }) {
  return (
    <div className="overflow-x-auto">
      <table className={cn('w-full border-collapse text-[13px]', className)}>{children}</table>
    </div>
  );
}

/** A column header. A known term (CTR, LCP, Strength…) gets its "i"; `info` gives one. */
export function Th({ children, numeric, className, info }) {
  const help = info === undefined ? termHelp(children) : info;
  return (
    <th
      className={cn(
        'sticky top-0 z-10 whitespace-nowrap border-b bg-muted/40 px-3 py-2 text-left text-[11px] font-medium uppercase tracking-wide text-muted-foreground',
        numeric && 'text-right',
        className,
      )}
    >
      {help ? (
        <span className="inline-flex items-center gap-1">
          {children}
          <InfoTip text={help} className="size-3.5 [&_svg]:size-3" />
        </span>
      ) : (
        children
      )}
    </th>
  );
}

export function Td({ children, numeric, className }) {
  return (
    <td className={cn('border-b px-3 py-2 align-middle', numeric && 'text-right tabular-nums', className)}>{children}</td>
  );
}

const RowLinkContext = createContext(null);

/** A table row that navigates. Hover is the only affordance a dense row needs. */
export function LinkRow({ to, children }) {
  return (
    <tr className="group relative cursor-pointer transition-colors hover:bg-muted/40">
      {to ? <RowLinkContext.Provider value={to}>{children}</RowLinkContext.Provider> : children}
    </tr>
  );
}

/** Wrap the first cell's content so the whole row is clickable without nesting anchors everywhere. */
export function RowLink({ children, className }) {
  const to = useContext(RowLinkContext);
  if (!to) return children;
  return (
    <Link to={to} className={cn('block outline-none after:absolute after:inset-0 after:content-[""]', className)}>
      {children}
    </Link>
  );
}

/** Small state dot + label. Quieter than a badge, which is why it works in a dense row. */
export function StateDot({ tone = 'neutral', children }) {
  const tones = {
    neutral: 'bg-muted-foreground/40',
    success: 'bg-emerald-500',
    warning: 'bg-amber-500',
    danger: 'bg-red-500',
    info: 'bg-primary',
  };
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
      <span className={cn('size-1.5 shrink-0 rounded-full', tones[tone])} />
      {children}
    </span>
  );
}

/** Compact metric. A row of these replaces a grid of oversized stat cards. */
export function Metric({ label, value, hint, tone, className, info }) {
  const help = info === undefined ? termHelp(label) : info;
  return (
    <div className={cn('min-w-0 px-4 py-3', className)}>
      <div className="flex items-center gap-1 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
        <span className="truncate">{label}</span>
        <InfoTip text={help} className="size-3.5 [&_svg]:size-3" />
      </div>
      <div className={cn('mt-0.5 text-xl font-semibold tabular-nums leading-none', tone)}>{value}</div>
      {hint && <div className="mt-1 truncate text-xs text-muted-foreground">{hint}</div>}
    </div>
  );
}

/** A row of metrics separated by dividers rather than boxed individually. */
export function MetricRow({ children, className }) {
  return (
    <div className={cn('grid divide-x divide-y rounded-lg border bg-card sm:grid-cols-2 sm:divide-y-0 lg:grid-cols-4', className)}>
      {children}
    </div>
  );
}

/** Score colours, shared by every surface that shows one. Grade bands match `gradeFor` on the server. */
export function scoreTone(score) {
  if (score == null) return 'text-muted-foreground';
  if (score >= 90) return 'text-emerald-600 dark:text-emerald-400';
  if (score >= 75) return 'text-emerald-600 dark:text-emerald-400';
  if (score >= 60) return 'text-amber-600 dark:text-amber-400';
  if (score >= 40) return 'text-orange-600 dark:text-orange-400';
  return 'text-red-600 dark:text-red-400';
}

/** Inline score. Just a number in the right colour — a ring per cell would be noise. */
export function ScoreCell({ score, className }) {
  return (
    <span className={cn('font-medium tabular-nums', scoreTone(score), className)}>{score ?? '—'}</span>
  );
}

/** Change since the previous measurement. Neutral when flat, because most weeks are flat. */
export function Delta({ value, className }) {
  if (value == null || value === 0) return <span className={cn('text-muted-foreground', className)}>—</span>;
  const up = value > 0;
  return (
    <span
      className={cn(
        'tabular-nums font-medium',
        up ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-600 dark:text-red-400',
        className,
      )}
    >
      {up ? '+' : ''}
      {value}
    </span>
  );
}

/**
 * Inline sparkline, drawn as a plain SVG path.
 * Recharts is right for a real chart; for a 60×20 trend inside a table row it would cost more than it returns.
 */
export function Sparkline({ values = [], width = 64, height = 20, className }) {
  const points = values.filter((value) => value != null);
  if (points.length < 2) return <span className="text-xs text-muted-foreground">—</span>;

  const min = Math.min(...points);
  const max = Math.max(...points);
  const span = max - min || 1;
  const step = width / (points.length - 1);
  const path = points
    .map((value, index) => `${index === 0 ? 'M' : 'L'}${(index * step).toFixed(1)},${(height - ((value - min) / span) * height).toFixed(1)}`)
    .join(' ');

  const rising = points.at(-1) >= points[0];
  return (
    <svg width={width} height={height} className={cn('overflow-visible', className)} aria-hidden>
      <path
        d={path}
        fill="none"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        className={rising ? 'stroke-emerald-500' : 'stroke-red-500'}
      />
    </svg>
  );
}
