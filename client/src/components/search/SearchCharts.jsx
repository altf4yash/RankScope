import { useEffect, useRef, useState } from 'react';
import { formatNumber, formatPct, formatPosition } from '@/lib/format';

/**
 * Search Console charts, plain SVG for the same reason as `ScoreTrend`: a few bars and a line do not
 * justify a charting library in the bundle.
 *
 * Drawn at the container's real pixel width rather than a fixed viewBox scaled to fit. Scaling a
 * 640-wide drawing into a 340px phone column shrank the 9px axis labels to about 5px.
 */

const PAD = { top: 8, bottom: 22, left: 34, right: 34 };
const HEIGHT = 170;

function useChartBox() {
  const ref = useRef(null);
  const [width, setWidth] = useState(640);
  useEffect(() => {
    const element = ref.current;
    if (!element) return undefined;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.max(240, Math.round(entry.contentRect.width))));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const VIEW = { width, height: HEIGHT, padTop: PAD.top, padBottom: PAD.bottom, padLeft: PAD.left, padRight: PAD.right };
  return { ref, VIEW, plotW: width - PAD.left - PAD.right, plotH: HEIGHT - PAD.top - PAD.bottom };
}

const shortDay = (day) =>
  new Date(`${day}T00:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

/** Every day from `from` to `to`, with days Google reported nothing for filled as zero. */
export function fillDays(rows, from, to) {
  const byDay = new Map(rows.map((row) => [row.day, row]));
  const days = [];
  for (let date = new Date(`${from}T00:00:00Z`); ; date.setUTCDate(date.getUTCDate() + 1)) {
    const day = date.toISOString().slice(0, 10);
    days.push(byDay.get(day) ?? { day, clicks: 0, impressions: 0, position: null, ctr: null });
    if (day >= to) return days;
  }
}

function DayLabels({ days, x, hover }) {
  return days.map((point, index) => {
    const show = index === 0 || index === days.length - 1 || hover === index;
    if (!show) return null;
    return (
      <text
        key={point.day}
        x={x(index)}
        y={HEIGHT - 6}
        textAnchor={days.length === 1 ? 'middle' : index === 0 ? 'start' : index === days.length - 1 ? 'end' : 'middle'}
        className="fill-muted-foreground text-[9px]"
      >
        {shortDay(point.day)}
      </text>
    );
  });
}

function Tooltip({ point, rows }) {
  if (!point) return null;
  return (
    <div className="pointer-events-none absolute right-0 top-0 rounded-md border bg-popover px-2.5 py-2 text-xs shadow-md">
      <div className="mb-1 font-medium">{shortDay(point.day)}</div>
      {rows.map(([label, value, color]) => (
        <div key={label} className="flex items-center justify-between gap-4">
          <span className="flex items-center gap-1.5 text-muted-foreground">
            {color && <span className="size-1.5 rounded-full" style={{ background: color }} />}
            {label}
          </span>
          <span className="font-medium tabular-nums">{value}</span>
        </div>
      ))}
    </div>
  );
}

/**
 * Impressions as bars (left axis), clicks as a line (right axis). Two axes because clicks are usually a
 * few percent of impressions; on one axis the clicks line would sit flat on the floor. Each axis is
 * labelled with its own colour so the scales cannot be confused.
 */
export function TrafficChart({ days }) {
  const [hover, setHover] = useState(null);
  const { ref, VIEW, plotW, plotH } = useChartBox();
  if (!days.length) {
    return (
      <div ref={ref} className="flex h-44 items-center justify-center text-[13px] text-muted-foreground">
        No data in this period.
      </div>
    );
  }

  const maxImpressions = Math.max(1, ...days.map((d) => d.impressions));
  const maxClicks = Math.max(1, ...days.map((d) => d.clicks));
  const slot = plotW / days.length;
  const x = (index) => VIEW.padLeft + slot * index + slot / 2;
  const yImp = (value) => VIEW.padTop + (1 - value / maxImpressions) * plotH;
  const yClk = (value) => VIEW.padTop + (1 - value / maxClicks) * plotH;
  const barW = Math.max(2, Math.min(18, slot * 0.6));
  const clicksPath = days.map((d, i) => `${i === 0 ? 'M' : 'L'}${x(i).toFixed(1)},${yClk(d.clicks).toFixed(1)}`).join(' ');
  const active = hover != null ? days[hover] : null;

  return (
    <div ref={ref}>
      <div className="relative">
        <svg viewBox={`0 0 ${VIEW.width} ${VIEW.height}`} className="w-full" role="img" aria-label="Clicks and impressions per day">
          {[0, 0.5, 1].map((fraction) => (
            <g key={fraction}>
              <line
                x1={VIEW.padLeft}
                x2={VIEW.width - VIEW.padRight}
                y1={VIEW.padTop + (1 - fraction) * plotH}
                y2={VIEW.padTop + (1 - fraction) * plotH}
                className="stroke-border"
                strokeDasharray={fraction === 0 ? undefined : '3 3'}
              />
              <text x={0} y={VIEW.padTop + (1 - fraction) * plotH + 3} className="fill-chart-2 text-[9px]">
                {formatNumber(Math.round(maxImpressions * fraction))}
              </text>
              <text x={VIEW.width} y={VIEW.padTop + (1 - fraction) * plotH + 3} textAnchor="end" className="fill-primary text-[9px]">
                {formatNumber(Math.round(maxClicks * fraction * 10) / 10)}
              </text>
            </g>
          ))}

          {days.map((d, i) => (
            <rect
              key={d.day}
              x={x(i) - barW / 2}
              y={yImp(d.impressions)}
              width={barW}
              height={VIEW.padTop + plotH - yImp(d.impressions)}
              rx={1.5}
              className={hover === i ? 'fill-chart-2' : 'fill-chart-2/40'}
            />
          ))}
          {days.length > 1 && <path d={clicksPath} fill="none" stroke="var(--primary)" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />}
          {days.map((d, i) =>
            days.length === 1 || hover === i ? <circle key={d.day} cx={x(i)} cy={yClk(d.clicks)} r={3} fill="var(--primary)" /> : null,
          )}

          {days.map((d, i) => (
            <rect
              key={`hit-${d.day}`}
              x={VIEW.padLeft + slot * i}
              y={VIEW.padTop}
              width={slot}
              height={plotH}
              fill="transparent"
              onMouseEnter={() => setHover(i)}
              onMouseLeave={() => setHover(null)}
            />
          ))}
          <DayLabels days={days} x={x} hover={hover} />
        </svg>
        <Tooltip
          point={active}
          rows={
            active
              ? [
                  ['Clicks', formatNumber(active.clicks), 'var(--primary)'],
                  ['Impressions', formatNumber(active.impressions), 'var(--chart-2)'],
                  ['CTR', formatPct(active.ctr)],
                  ['Position', formatPosition(active.position)],
                ]
              : []
          }
        />
      </div>
      <div className="mt-2 flex flex-wrap gap-3 text-xs text-muted-foreground">
        <span className="flex items-center gap-1.5">
          <span className="h-0.5 w-3 rounded-full bg-primary" /> Clicks (right axis)
        </span>
        <span className="flex items-center gap-1.5">
          <span className="size-2 rounded-[2px] bg-chart-2/60" /> Impressions (left axis)
        </span>
      </div>
    </div>
  );
}

/**
 * Average position per day, with #1 at the top: up means better, as a reader expects. The axis goes
 * to at least #10 so a move from #2 to #3 does not fill the whole chart and look like a collapse.
 */
export function PositionChart({ days }) {
  const [hover, setHover] = useState(null);
  const { ref, VIEW, plotW, plotH } = useChartBox();
  const ranked = days.filter((d) => d.position != null);
  if (!ranked.length) {
    return (
      <div ref={ref} className="flex h-36 items-center justify-center text-[13px] text-muted-foreground">
        No impressions in this period.
      </div>
    );
  }

  const worst = Math.max(10, Math.ceil(Math.max(...ranked.map((d) => d.position)) / 5) * 5);
  const slot = plotW / days.length;
  const x = (index) => VIEW.padLeft + slot * index + slot / 2;
  const y = (position) => VIEW.padTop + ((position - 1) / (worst - 1)) * plotH;
  // Break the line on days without impressions rather than drawing through a position nobody saw
  const path = days
    .map((d, i) => (d.position == null ? null : `${i === 0 || days[i - 1].position == null ? 'M' : 'L'}${x(i).toFixed(1)},${y(d.position).toFixed(1)}`))
    .filter(Boolean)
    .join(' ');
  const active = hover != null ? days[hover] : null;
  const ticks = [1, Math.round((worst + 1) / 2), worst];

  return (
    <div ref={ref} className="relative">
      <svg viewBox={`0 0 ${VIEW.width} ${VIEW.height}`} className="w-full" role="img" aria-label="Average position per day">
        {ticks.map((tick) => (
          <g key={tick}>
            <line x1={VIEW.padLeft} x2={VIEW.width - VIEW.padRight} y1={y(tick)} y2={y(tick)} className="stroke-border" strokeDasharray="3 3" />
            <text x={0} y={y(tick) + 3} className="fill-muted-foreground text-[9px]">
              #{tick}
            </text>
          </g>
        ))}
        {/* Page one ends at #10: the line that matters most for a striking-distance query */}
        {worst > 10 && (
          <line x1={VIEW.padLeft} x2={VIEW.width - VIEW.padRight} y1={y(10.5)} y2={y(10.5)} className="stroke-amber-500/60" />
        )}
        <path d={path} fill="none" stroke="var(--primary)" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
        {days.map((d, i) =>
          d.position != null && (ranked.length === 1 || hover === i) ? <circle key={d.day} cx={x(i)} cy={y(d.position)} r={3} fill="var(--primary)" /> : null,
        )}
        {days.map((d, i) => (
          <rect
            key={`hit-${d.day}`}
            x={VIEW.padLeft + slot * i}
            y={VIEW.padTop}
            width={slot}
            height={plotH}
            fill="transparent"
            onMouseEnter={() => setHover(i)}
            onMouseLeave={() => setHover(null)}
          />
        ))}
        <DayLabels days={days} x={x} hover={hover} />
      </svg>
      <Tooltip
        point={active}
        rows={
          active
            ? [
                ['Position', formatPosition(active.position)],
                ['Clicks', formatNumber(active.clicks)],
                ['Impressions', formatNumber(active.impressions)],
              ]
            : []
        }
      />
    </div>
  );
}
