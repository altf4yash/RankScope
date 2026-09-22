import { cn } from '@/lib/utils';

/** Text/stroke colors for a 0–100 score: A–B green, C amber, D–F red. */
export function scoreTone(score) {
  if (score == null) return { text: 'text-muted-foreground', stroke: 'stroke-muted-foreground/40', badge: 'bg-muted text-muted-foreground' };
  if (score >= 75) return { text: 'text-emerald-600', stroke: 'stroke-emerald-500', badge: 'border-emerald-500/20 bg-emerald-500/10 text-emerald-700' };
  if (score >= 60) return { text: 'text-amber-600', stroke: 'stroke-amber-500', badge: 'border-amber-500/20 bg-amber-500/10 text-amber-700' };
  return { text: 'text-red-600', stroke: 'stroke-red-500', badge: 'border-red-500/20 bg-red-500/10 text-red-700' };
}

/** Circular score gauge with the number in the middle. */
export function ScoreRing({ score, grade, size = 120, label }) {
  const stroke = size / 12;
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const progress = score == null ? 0 : Math.max(0, Math.min(100, score)) / 100;
  const tone = scoreTone(score);

  return (
    <div className="relative shrink-0" style={{ width: size, height: size }} role="img" aria-label={`${label || 'Score'}: ${score ?? 'n/a'} out of 100`}>
      <svg width={size} height={size} className="-rotate-90">
        <circle cx={size / 2} cy={size / 2} r={radius} fill="none" strokeWidth={stroke} className="stroke-muted" />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={circumference * (1 - progress)}
          className={cn('transition-[stroke-dashoffset] duration-700', tone.stroke)}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className={cn('font-semibold tabular-nums tracking-tight', tone.text)} style={{ fontSize: size * 0.28 }}>
          {score ?? '—'}
        </span>
        {/* The label doesn't fit inside small rings */}
        {grade && size >= 90 && <span className="text-xs font-medium text-muted-foreground">Grade {grade}</span>}
      </div>
    </div>
  );
}

/** Compact score pill for tables. */
export function ScoreBadge({ score, className }) {
  if (score == null) return <span className="text-xs text-muted-foreground">—</span>;
  return (
    <span className={cn('inline-flex min-w-9 justify-center rounded-md border px-1.5 py-0.5 text-xs font-semibold tabular-nums', scoreTone(score).badge, className)}>
      {score}
    </span>
  );
}
