import { cn } from '@/lib/utils';

/** The assistant's name, wherever it is shown or spoken. */
export const ASSISTANT_NAME = 'Scout';

/**
 * Scout's mark: a scope's reticle (RankScope) around a spark (the AI). `active` turns the reticle slowly
 * while Scout is working; anyone who asked for less motion sees it still.
 */
export function ScoutMark({ className, active = false }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className={cn('size-5', className)}>
      <g className={active ? 'motion-safe:animate-spin motion-safe:[animation-duration:2.6s]' : undefined} style={{ transformOrigin: '12px 12px' }}>
        <circle cx="12" cy="12" r="8.25" stroke="currentColor" strokeWidth="1.6" strokeOpacity="0.9" />
        <path d="M12 1.6v2.9M12 19.5v2.9M1.6 12h2.9M19.5 12h2.9" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
      </g>
      <path
        d="M12 7.6c.35 2.3 1.8 3.95 4.1 4.4-2.3.45-3.75 2.1-4.1 4.4-.35-2.3-1.8-3.95-4.1-4.4 2.3-.45 3.75-2.1 4.1-4.4Z"
        fill="currentColor"
      />
      <circle cx="16.4" cy="7.6" r="0.95" fill="currentColor" />
    </svg>
  );
}
