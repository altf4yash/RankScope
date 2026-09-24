import { useState } from 'react';
import { PILLARS } from '@/lib/pillars';
import { cn } from '@/lib/utils';

/**
 * Score history for one site, drawn as plain SVG.
 *
 * Deliberately not a charting library: this is four polylines on a fixed 0–100 axis, and Recharts
 * would add ~400 kB to a bundle already flagged as too large for one line of geometry.
 *
 * The choice that matters is the fixed 0–100 domain. Auto-scaling a flat quarter turns noise into a
 * dramatic-looking climb, which is exactly the lie an SEO dashboard must not tell.
 */

const SERIES = [
  { key: 'overall', label: 'Overall', stroke: 'var(--primary)', width: 2 },
  { key: 'seo', label: 'SEO', stroke: 'var(--chart-2)', width: 1.25 },
  { key: 'aeo', label: 'AEO', stroke: 'var(--chart-3)', width: 1.25 },
  { key: 'geo', label: 'GEO', stroke: 'var(--chart-4)', width: 1.25 },
];

const VIEW = { width: 640, height: 180, padTop: 8, padBottom: 22, padLeft: 28, padRight: 8 };

const shortDate = (iso) => new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

export function ScoreTrend({ history }) {
  const [hover, setHover] = useState(null);

  if (!history?.length) {
    return <div className="flex h-48 items-center justify-center text-[13px] text-muted-foreground">No crawls recorded yet.</div>;
  }

  // One point is a reading, not a trend. Drawing a flat line would imply stability we have not measured.
  if (history.length === 1) {
    const point = history[0];
    return (
      <div className="flex h-48 flex-col items-center justify-center gap-2 text-center">
        <div className="text-3xl font-semibold tabular-nums">{point.overall ?? '—'}</div>
        <p className="text-[13px] text-muted-foreground">First crawl, {shortDate(point.createdAt)}. Crawl again to start a trend.</p>
        <div className="flex gap-4 text-xs text-muted-foreground">
          {PILLARS.map(({ key, label }) => (
            <span key={key}>
              {label} <span className="font-medium tabular-nums text-foreground">{point[key] ?? '—'}</span>
            </span>
          ))}
        </div>
      </div>
    );
  }

  const plotW = VIEW.width - VIEW.padLeft - VIEW.padRight;
  const plotH = VIEW.height - VIEW.padTop - VIEW.padBottom;
  const x = (index) => VIEW.padLeft + (index / (history.length - 1)) * plotW;
  const y = (score) => VIEW.padTop + (1 - score / 100) * plotH;

  const pathFor = (key) =>
    history
      .map((point, index) => (point[key] == null ? null : `${index === 0 ? 'M' : 'L'}${x(index).toFixed(1)},${y(point[key]).toFixed(1)}`))
      .filter(Boolean)
      .join(' ')
      .replace(/^L/, 'M');

  const active = hover != null ? history[hover] : null;

  return (
    <div>
      <div className="relative">
        <svg viewBox={`0 0 ${VIEW.width} ${VIEW.height}`} className="w-full" role="img" aria-label="Score history">
          {[0, 25, 50, 75, 100].map((tick) => (
            <g key={tick}>
              <line
                x1={VIEW.padLeft}
                x2={VIEW.width - VIEW.padRight}
                y1={y(tick)}
                y2={y(tick)}
                className="stroke-border"
                strokeDasharray={tick === 0 ? undefined : '3 3'}
              />
              <text x={0} y={y(tick) + 3} className="fill-muted-foreground text-[9px]">
                {tick}
              </text>
            </g>
          ))}

          {SERIES.map(({ key, stroke, width }) => (
            <path key={key} d={pathFor(key)} fill="none" stroke={stroke} strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" />
          ))}

          {/* An invisible hit area per point keeps hover usable even when the lines overlap */}
          {history.map((point, index) => (
            <g key={point.jobId ?? index}>
              <rect
                x={x(index) - plotW / (history.length - 1) / 2}
                y={VIEW.padTop}
                width={plotW / (history.length - 1)}
                height={plotH}
                fill="transparent"
                onMouseEnter={() => setHover(index)}
                onMouseLeave={() => setHover(null)}
              />
              {hover === index && (
                <>
                  <line x1={x(index)} x2={x(index)} y1={VIEW.padTop} y2={VIEW.padTop + plotH} className="stroke-muted-foreground/40" />
                  {SERIES.map(({ key, stroke }) =>
                    point[key] == null ? null : <circle key={key} cx={x(index)} cy={y(point[key])} r={3} fill={stroke} />,
                  )}
                </>
              )}
            </g>
          ))}

          {history.map((point, index) => {
            // Label only the ends and the hovered point, so a long history does not turn into a wall of dates
            const show = index === 0 || index === history.length - 1 || hover === index;
            if (!show) return null;
            return (
              <text
                key={`label-${point.jobId ?? index}`}
                x={x(index)}
                y={VIEW.height - 6}
                textAnchor={index === 0 ? 'start' : index === history.length - 1 ? 'end' : 'middle'}
                className="fill-muted-foreground text-[9px]"
              >
                {shortDate(point.createdAt)}
              </text>
            );
          })}
        </svg>

        {active && (
          <div className="pointer-events-none absolute right-0 top-0 rounded-md border bg-popover px-2.5 py-2 text-xs shadow-md">
            <div className="mb-1 font-medium">{shortDate(active.createdAt)}</div>
            {SERIES.map(({ key, label, stroke }) => (
              <div key={key} className="flex items-center justify-between gap-4">
                <span className="flex items-center gap-1.5 text-muted-foreground">
                  <span className="size-1.5 rounded-full" style={{ background: stroke }} />
                  {label}
                </span>
                <span className="font-medium tabular-nums">{active[key] ?? '—'}</span>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="mt-2 flex flex-wrap gap-3 text-xs text-muted-foreground">
        {SERIES.map(({ key, label, stroke }) => (
          <span key={key} className={cn('flex items-center gap-1.5')}>
            <span className="size-1.5 rounded-full" style={{ background: stroke }} />
            {label}
          </span>
        ))}
      </div>
    </div>
  );
}
